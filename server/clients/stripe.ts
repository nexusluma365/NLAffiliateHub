import Stripe from 'stripe';

export interface PaymentDetails {
  chargeId: string | null;
  /** Stripe processing fee in minor units; null when the balance transaction is not available yet. */
  feeCents: number | null;
  /** Amount that reached the Stripe balance after fees; null when unknown. */
  netCents: number | null;
}

export interface ConnectAccountStatus {
  id: string;
  payoutsEnabled: boolean;
  detailsSubmitted: boolean;
  transfersActive: boolean;
  /** Stripe's reason the account cannot receive transfers yet (e.g. requirements.past_due). */
  disabledReason?: string | null;
  /** Number of requirements the affiliate still has to complete in Stripe-hosted onboarding. */
  currentlyDue?: number;
}

/** Narrow surface of Stripe used by the services (makes them testable with fakes). */
export interface StripeGateway {
  createCheckoutSession(params: Stripe.Checkout.SessionCreateParams, idempotencyKey?: string): Promise<{ id: string; url: string | null; expires_at?: number | null; client_secret?: string | null }>;
  retrievePrice(id: string): Promise<{ id: string; unit_amount: number | null; currency: string; active: boolean; type: string; product?: string | null }>;
  constructEvent(rawBody: string, signature: string): Stripe.Event;
  /** Verifies events from the Connect ("connected accounts") webhook endpoint, which has its own secret. */
  constructConnectEvent(rawBody: string, signature: string): Stripe.Event;
  ping(): Promise<void>;
  /** Charge, fee and net for a PaymentIntent (expands the latest charge's balance transaction). */
  getPaymentDetails(paymentIntentId: string): Promise<PaymentDetails>;
  /** The Checkout Session that created a PaymentIntent (used when events arrive out of order). */
  findSessionByPaymentIntent(paymentIntentId: string): Promise<Stripe.Checkout.Session | null>;
  /** Authoritative server-side read of a Checkout Session (used when the buyer returns from Stripe). */
  retrieveCheckoutSession(sessionId: string): Promise<Stripe.Checkout.Session>;
  getBalance(): Promise<{ available: { amount: number; currency: string }[]; pending: { amount: number; currency: string }[] }>;
  // Stripe Connect (affiliate payouts)
  /**
   * Creates the affiliate's connected account (Accounts v1, Express dashboard, transfers only).
   * `recipient` signs the account to Stripe's recipient service agreement, required when the
   * affiliate's country differs from the platform's (cross-border payouts).
   */
  createConnectAccount(input: { email: string; country: string; affiliateId: string; recipient: boolean }): Promise<{ id: string }>;
  createAccountLink(accountId: string, refreshUrl: string, returnUrl: string): Promise<string>;
  createDashboardLink(accountId: string): Promise<string>;
  getAccountStatus(accountId: string): Promise<ConnectAccountStatus>;
  createTransfer(input: { amountCents: number; currency: string; destination: string; payoutId: string; affiliateId: string }, idempotencyKey: string): Promise<{ id: string }>;
}

export function createStripeGateway(secretKey: string, webhookSecret: string, connectWebhookSecret?: string): StripeGateway {
  const stripe = new Stripe(secretKey, { maxNetworkRetries: 2, timeout: 15_000, appInfo: { name: 'nexus-luma-marketplace' } });
  return {
    async createCheckoutSession(params, idempotencyKey) {
      const s = await stripe.checkout.sessions.create(params, idempotencyKey ? { idempotencyKey } : undefined);
      return { id: s.id, url: s.url, expires_at: s.expires_at, client_secret: s.client_secret };
    },
    async retrievePrice(id) {
      const p = await stripe.prices.retrieve(id);
      return { id: p.id, unit_amount: p.unit_amount, currency: p.currency, active: p.active, type: p.type, product: typeof p.product === 'string' ? p.product : p.product?.id ?? null };
    },
    constructEvent(rawBody, signature) {
      return stripe.webhooks.constructEvent(rawBody, signature, webhookSecret);
    },
    constructConnectEvent(rawBody, signature) {
      if (!connectWebhookSecret) throw new Error('STRIPE_CONNECT_WEBHOOK_SECRET is not configured');
      return stripe.webhooks.constructEvent(rawBody, signature, connectWebhookSecret);
    },
    async ping() {
      await stripe.balance.retrieve();
    },
    async getPaymentDetails(paymentIntentId) {
      const pi = await stripe.paymentIntents.retrieve(paymentIntentId, { expand: ['latest_charge.balance_transaction'] });
      const charge = pi.latest_charge && typeof pi.latest_charge !== 'string' ? pi.latest_charge : null;
      const bt = charge?.balance_transaction && typeof charge.balance_transaction !== 'string' ? charge.balance_transaction : null;
      return {
        chargeId: charge?.id ?? (typeof pi.latest_charge === 'string' ? pi.latest_charge : null),
        feeCents: bt ? bt.fee : null,
        netCents: bt ? bt.net : null,
      };
    },
    async findSessionByPaymentIntent(paymentIntentId) {
      const list = await stripe.checkout.sessions.list({ payment_intent: paymentIntentId, limit: 1 });
      return list.data[0] ?? null;
    },
    async retrieveCheckoutSession(sessionId) {
      return stripe.checkout.sessions.retrieve(sessionId);
    },
    async getBalance() {
      const b = await stripe.balance.retrieve();
      return {
        available: b.available.map((x) => ({ amount: x.amount, currency: x.currency })),
        pending: b.pending.map((x) => ({ amount: x.amount, currency: x.currency })),
      };
    },
    async createConnectAccount({ email, country, affiliateId, recipient }) {
      // Accounts v1 with controller properties (Stripe's current recommendation, equivalent to an
      // Express account). Nexus Luma is the merchant of record: affiliates never take card payments,
      // they only receive transfers, so only the `transfers` capability is requested.
      const a = await stripe.accounts.create(
        {
          country,
          email,
          controller: {
            stripe_dashboard: { type: 'express' },
            fees: { payer: 'application' },
            losses: { payments: 'application' },
            requirement_collection: 'stripe',
          },
          capabilities: { transfers: { requested: true } },
          ...(recipient ? { tos_acceptance: { service_agreement: 'recipient' } } : {}),
          business_type: 'individual',
          metadata: { affiliate_id: affiliateId, role: 'affiliate_commission_recipient' },
        },
        { idempotencyKey: `connect-account:${affiliateId}:${country}` },
      );
      return { id: a.id };
    },
    async createAccountLink(accountId, refreshUrl, returnUrl) {
      const link = await stripe.accountLinks.create({ account: accountId, refresh_url: refreshUrl, return_url: returnUrl, type: 'account_onboarding' });
      return link.url;
    },
    async createDashboardLink(accountId) {
      const link = await stripe.accounts.createLoginLink(accountId);
      return link.url;
    },
    async getAccountStatus(accountId) {
      const a = await stripe.accounts.retrieve(accountId);
      return {
        id: a.id,
        payoutsEnabled: Boolean(a.payouts_enabled),
        detailsSubmitted: Boolean(a.details_submitted),
        transfersActive: a.capabilities?.transfers === 'active',
        disabledReason: a.requirements?.disabled_reason ?? null,
        currentlyDue: a.requirements?.currently_due?.length ?? 0,
      };
    },
    async createTransfer({ amountCents, currency, destination, payoutId, affiliateId }, idempotencyKey) {
      const t = await stripe.transfers.create(
        { amount: amountCents, currency, destination, transfer_group: `payout_${payoutId}`, metadata: { payout_id: payoutId, affiliate_id: affiliateId } },
        { idempotencyKey },
      );
      return { id: t.id };
    },
  };
}
