import Stripe from 'stripe';

/** Narrow surface of Stripe used by the services (makes them testable with fakes). */
export interface StripeGateway {
  createCheckoutSession(params: Stripe.Checkout.SessionCreateParams, idempotencyKey?: string): Promise<{ id: string; url: string | null }>;
  retrievePrice(id: string): Promise<{ id: string; unit_amount: number | null; currency: string; active: boolean; type: string }>;
  constructEvent(rawBody: string, signature: string): Stripe.Event;
  ping(): Promise<void>;
}

export function createStripeGateway(secretKey: string, webhookSecret: string): StripeGateway {
  const stripe = new Stripe(secretKey, { maxNetworkRetries: 2, timeout: 15_000, appInfo: { name: 'nexus-luma-marketplace' } });
  return {
    async createCheckoutSession(params, idempotencyKey) {
      const s = await stripe.checkout.sessions.create(params, idempotencyKey ? { idempotencyKey } : undefined);
      return { id: s.id, url: s.url };
    },
    async retrievePrice(id) {
      const p = await stripe.prices.retrieve(id);
      return { id: p.id, unit_amount: p.unit_amount, currency: p.currency, active: p.active, type: p.type };
    },
    constructEvent(rawBody, signature) {
      return stripe.webhooks.constructEvent(rawBody, signature, webhookSecret);
    },
    async ping() {
      await stripe.balance.retrieve();
    },
  };
}
