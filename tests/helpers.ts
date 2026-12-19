// Test doubles. Every provider here is a SIMULATION that follows the provider's documented API;
// these tests never contact Stripe, Supabase, R2 or Resend. Live checks are listed in docs/TESTING.md.
import { randomUUID } from 'node:crypto';
import type Stripe from 'stripe';
import type { ConnectAccountStatus, PaymentDetails, StripeGateway } from '../server/clients/stripe';
import type { Deps } from '../server/deps';
import { silentLogger } from '../server/logger';
import { MemoryRepo } from '../server/repo/memory';
import type { Affiliate, Product, Profile } from '../server/repo/types';

export class FakeStripe implements StripeGateway {
  sessions: { params: Stripe.Checkout.SessionCreateParams; idempotencyKey?: string; id: string }[] = [];
  prices = new Map<string, { id: string; unit_amount: number | null; currency: string; active: boolean; type: string }>();
  paymentDetails = new Map<string, PaymentDetails>();
  sessionsByPaymentIntent = new Map<string, Stripe.Checkout.Session>();
  accounts = new Map<string, ConnectAccountStatus>();
  transfers: { id: string; amountCents: number; currency: string; destination: string; idempotencyKey: string }[] = [];
  failTransfers: Error | null = null;
  failCheckout: Error | null = null;

  async createCheckoutSession(params: Stripe.Checkout.SessionCreateParams, idempotencyKey?: string) {
    if (this.failCheckout) throw this.failCheckout;
    // Stripe idempotency: the same key returns the same session.
    const existing = idempotencyKey ? this.sessions.find((s) => s.idempotencyKey === idempotencyKey) : undefined;
    const embedded = (p: Stripe.Checkout.SessionCreateParams, id: string) => (p.ui_mode === 'embedded' ? { url: null, client_secret: `${id}_secret_x` } : { url: `https://checkout.stripe.com/c/pay/${id}` });
    if (existing) return { id: existing.id, ...embedded(existing.params, existing.id), expires_at: null };
    const id = `cs_test_${this.sessions.length + 1}`;
    this.sessions.push({ params, idempotencyKey, id });
    return { id, ...embedded(params, id), expires_at: Math.floor(Date.now() / 1000) + 86_400 };
  }
  get params() {
    return this.sessions.map((s) => s.params);
  }
  async retrievePrice(id: string) {
    const p = this.prices.get(id);
    if (!p) throw new Error('No such price');
    return p;
  }
  constructEvent(): Stripe.Event {
    throw new Error('not used in unit tests');
  }
  constructConnectEvent(): Stripe.Event {
    throw new Error('not used in unit tests');
  }
  async ping() {}
  async getPaymentDetails(pi: string) {
    return this.paymentDetails.get(pi) ?? { chargeId: `ch_${pi}`, feeCents: 311, netCents: null };
  }
  async findSessionByPaymentIntent(pi: string) {
    return this.sessionsByPaymentIntent.get(pi) ?? null;
  }
  /** Sessions Stripe would return from checkout.sessions.retrieve (tests register them here). */
  retrievable = new Map<string, Stripe.Checkout.Session>();
  async retrieveCheckoutSession(id: string) {
    const s = this.retrievable.get(id);
    if (!s) throw new Error('No such checkout.session');
    return s;
  }
  availableCents = 100_000;
  async getBalance() {
    return { available: [{ amount: this.availableCents, currency: 'usd' }], pending: [{ amount: 5_000, currency: 'usd' }] };
  }
  accountCreates: { email: string; country: string; affiliateId: string; recipient: boolean }[] = [];
  async createConnectAccount(input: { email: string; country: string; affiliateId: string; recipient: boolean }) {
    this.accountCreates.push(input);
    const id = `acct_${input.affiliateId.slice(0, 8)}`;
    if (!this.accounts.has(id)) this.accounts.set(id, { id, payoutsEnabled: false, detailsSubmitted: false, transfersActive: false });
    return { id };
  }
  async createAccountLink(accountId: string, _refresh: string, returnUrl: string) {
    return `https://connect.stripe.com/setup/e/${accountId}?return=${encodeURIComponent(returnUrl)}`;
  }
  async createDashboardLink(accountId: string) {
    return `https://connect.stripe.com/express/${accountId}`;
  }
  async getAccountStatus(accountId: string) {
    const a = this.accounts.get(accountId);
    if (!a) throw new Error('No such account');
    return a;
  }
  async createTransfer(input: { amountCents: number; currency: string; destination: string; payoutId: string }, idempotencyKey: string) {
    if (this.failTransfers) throw this.failTransfers;
    const existing = this.transfers.find((t) => t.idempotencyKey === idempotencyKey);
    if (existing) return { id: existing.id };
    const t = { id: `tr_${this.transfers.length + 1}`, amountCents: input.amountCents, currency: input.currency, destination: input.destination, idempotencyKey };
    this.transfers.push(t);
    return { id: t.id };
  }
}

export class FakeStorage {
  objects = new Map<string, { size: number; contentType: string }>();
  signedGets: string[] = [];
  async presignPut(bucket: string, key: string) {
    return `https://r2.example/${bucket}/${key}?X-Amz-Signature=put`;
  }
  async presignGet(key: string, _name: string, ttl: number) {
    this.signedGets.push(key);
    return `https://r2.example/private/${key}?X-Amz-Expires=${ttl}&X-Amz-Signature=get`;
  }
  async head(bucket: string, key: string) {
    return this.objects.get(`${bucket}:${key}`) ?? null;
  }
  publicUrl(key: string) {
    return `https://cdn.example/${key}`;
  }
}

export class FakeMailer {
  sent: { to: string; subject: string; text: string }[] = [];
  fail = false;
  async send(m: { to: string; subject: string; html: string; text: string }) {
    if (this.fail) throw new Error('mail down');
    this.sent.push({ to: m.to, subject: m.subject, text: m.text });
  }
}

export const APP = 'https://app.nexusluma.test';

export function makeDeps(overrides: Partial<Deps['config']> = {}) {
  const repo = new MemoryRepo();
  const stripe = new FakeStripe();
  const storage = new FakeStorage();
  const mailer = new FakeMailer();
  const deps: Deps = {
    repo,
    stripe,
    storage,
    mailer,
    logger: silentLogger,
    config: {
      appBaseUrl: APP,
      supportEmail: 'support@nexusluma.test',
      salesPageHosts: ['app.nexusluma.test'],
      autoApproveAffiliates: true,
      downloadUrlTtlSeconds: 300,
      adminAlertEmails: ['ops@nexusluma.test'],
      ipHashSecret: 'test-secret-0123456789',
      automaticTax: false,
      connectEnabled: true,
      connectCountry: 'US',
      ...overrides,
    },
  };
  return { deps, repo, stripe, storage, mailer };
}

export function addProduct(repo: MemoryRepo, patch: Partial<Product> = {}): Product {
  const id = patch.id ?? randomUUID();
  const slug = patch.slug ?? `focus-workbook-${id.slice(0, 6)}`;
  const p: Product = {
    id,
    name: 'Focus Workbook',
    slug,
    short_description: 'A workbook',
    transformation_description: 'Go from scattered to focused',
    full_description: 'Full description',
    category_id: randomUUID(),
    price_cents: 4900,
    currency: 'usd',
    commission_type: 'percentage',
    commission_value: 4000,
    commission_display: '40%',
    sales_page_url: null,
    checkout_configuration_id: null,
    image_url: 'https://cdn.example/img.png',
    status: 'published',
    featured: false,
    is_sample: false,
    max_downloads: null,
    access_days: null,
    ...patch,
  };
  repo.products.set(id, p);
  return p;
}

export function addAffiliateUser(repo: MemoryRepo, email = 'alice@example.com', patch: Partial<Affiliate> = {}) {
  const authId = randomUUID();
  const profile: Profile = { id: randomUUID(), auth_user_id: authId, full_name: 'Alice Smith', email, role: 'affiliate' };
  repo.profiles.set(profile.id, profile);
  const affiliate: Affiliate = {
    id: randomUUID(),
    user_id: profile.id,
    public_id: repo.nextPublicId(),
    status: 'pending',
    status_reason: null,
    approved_at: null,
    payout_method: 'none',
    payout_email: null,
    stripe_connect_account_id: null,
    stripe_payouts_enabled: false,
    ...patch,
  };
  repo.affiliates.set(affiliate.id, affiliate);
  return { user: { id: authId, email, emailConfirmed: true }, profile, affiliate };
}

/** A Stripe Checkout Session as delivered in checkout.session.completed for a session we created. */
export function paidSession(productId: string, overrides: Partial<Stripe.Checkout.Session> = {}, metadata: Record<string, string> = {}): Stripe.Checkout.Session {
  return {
    id: 'cs_test_paid_1',
    object: 'checkout.session',
    mode: 'payment',
    payment_status: 'paid',
    amount_total: 4900,
    amount_subtotal: 4900,
    total_details: { amount_discount: 0, amount_shipping: 0, amount_tax: 0 },
    currency: 'usd',
    customer: 'cus_123',
    customer_details: { email: 'buyer@example.com', name: 'Buyer One' },
    payment_intent: 'pi_123',
    metadata: { product_id: productId, expected_amount_cents: '4900', ...metadata },
    ...overrides,
  } as unknown as Stripe.Checkout.Session;
}

/** The session Stripe would send for a checkout created through createCheckoutSession (n = 1-based). */
export function sessionFromCheckout(stripe: FakeStripe, n = 1, overrides: Partial<Stripe.Checkout.Session> = {}): Stripe.Checkout.Session {
  const s = stripe.sessions[n - 1];
  const unit = s.params.line_items?.[0]?.price_data?.unit_amount ?? 4900;
  return paidSession(s.params.metadata!.product_id as string, {
    id: s.id, amount_total: unit, amount_subtotal: unit, payment_intent: `pi_${s.id}`, client_reference_id: s.params.client_reference_id ?? null, ...overrides,
  }, s.params.metadata as Record<string, string>);
}

export function stripeEvent(id: string, type: string, object: unknown): Stripe.Event {
  return { id, type, object: 'event', created: Math.floor(Date.now() / 1000), data: { object } } as unknown as Stripe.Event;
}

/** Simulates a browser following an affiliate link: records the click and returns the visitor cookie + click id. */
export async function clickLink(repo: MemoryRepo, slug: string, publicId: string, visitorId = `visitor-${randomUUID().slice(0, 12)}`) {
  const r = await repo.recordClick({ slug, publicId, visitorId, ipHash: 'iphash', device: 'mobile', referrerHost: null, params: {} });
  return { visitorId, clickId: r?.click_id ?? null, cookie: `nl_vid=${visitorId}`, eligible: r?.eligible ?? false };
}

export function tokenFromEmail(text: string) {
  const m = /download\?token=([A-Za-z0-9_-]+)/.exec(text);
  if (!m) throw new Error('no token in email');
  return m[1];
}
