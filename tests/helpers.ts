import { randomUUID } from 'node:crypto';
import type Stripe from 'stripe';
import type { RewardfulAffiliate, RewardfulCampaign, RewardfulCommission, RewardfulPayout } from '../server/clients/rewardful';
import type { Deps, RewardfulApi } from '../server/deps';
import { silentLogger } from '../server/logger';
import { MemoryRepo } from '../server/repo/memory';
import type { Affiliate, Product, Profile } from '../server/repo/types';

export class FakeRewardful implements RewardfulApi {
  affiliates = new Map<string, RewardfulAffiliate>();
  campaigns = new Map<string, RewardfulCampaign>();
  commissions: RewardfulCommission[] = [];
  payouts: RewardfulPayout[] = [];
  fail: Error | null = null;
  calls: string[] = [];

  private guard(name: string) {
    this.calls.push(name);
    if (this.fail) throw this.fail;
  }
  async findAffiliateByEmail(email: string) {
    this.guard('findAffiliateByEmail');
    return [...this.affiliates.values()].find((a) => a.email === email) ?? null;
  }
  async createAffiliate(input: { first_name: string; last_name: string; email: string; campaign_id?: string }) {
    this.guard('createAffiliate');
    const id = randomUUID();
    const token = input.first_name.toLowerCase().replace(/[^a-z0-9]/g, '') + '-' + id.slice(0, 4);
    const a: RewardfulAffiliate = {
      id,
      email: input.email,
      first_name: input.first_name,
      last_name: input.last_name,
      state: 'active',
      campaign: input.campaign_id ? { id: input.campaign_id } : { id: 'camp_default' },
      links: [{ id: randomUUID(), url: `https://shop.example.com/?via=${token}`, token, visitors: 0, leads: 0, conversions: 0 }],
    };
    this.affiliates.set(id, a);
    return a;
  }
  async getAffiliate(id: string) {
    this.guard('getAffiliate');
    const a = this.affiliates.get(id);
    if (!a) throw new Error('not found');
    return a;
  }
  async getSsoUrl(id: string) {
    this.guard('getSsoUrl');
    return `https://nexusluma.getrewardful.com/sso?affiliate=${id}`;
  }
  async listCampaigns() {
    this.guard('listCampaigns');
    return [...this.campaigns.values()];
  }
  async getCampaign(id: string) {
    this.guard('getCampaign');
    const c = this.campaigns.get(id);
    if (!c) throw new Error('campaign not found');
    return c;
  }
  async listCommissions(params: { affiliate_id?: string; page?: number }) {
    this.guard('listCommissions');
    const data = this.commissions.filter((c) => !params.affiliate_id || (c.sale?.affiliate as { id: string } | undefined)?.id === params.affiliate_id);
    return { data, pagination: { next_page: null } };
  }
  async listPayouts(params: { state?: string }) {
    this.guard('listPayouts');
    return { data: this.payouts.filter((p) => !params.state || p.state === params.state), pagination: { next_page: null } };
  }
  async *paginate<T>(fetchPage: (page: number) => Promise<{ data: T[]; pagination?: { next_page?: number | null } }>) {
    let page: number | null | undefined = 1;
    while (page) {
      const res = await fetchPage(page);
      for (const x of res.data) yield x;
      page = res.pagination?.next_page;
    }
  }
}

export class FakeStripe {
  sessions: Stripe.Checkout.SessionCreateParams[] = [];
  prices = new Map<string, { id: string; unit_amount: number | null; currency: string; active: boolean; type: string }>();
  async createCheckoutSession(params: Stripe.Checkout.SessionCreateParams) {
    this.sessions.push(params);
    const id = `cs_test_${this.sessions.length}`;
    return { id, url: `https://checkout.stripe.com/c/pay/${id}` };
  }
  async retrievePrice(id: string) {
    const p = this.prices.get(id);
    if (!p) throw new Error('No such price');
    return p;
  }
  constructEvent(): Stripe.Event {
    throw new Error('not used in unit tests');
  }
  async ping() {}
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

export function makeDeps(overrides: Partial<Deps['config']> = {}) {
  const repo = new MemoryRepo();
  const rewardful = new FakeRewardful();
  const stripe = new FakeStripe();
  const storage = new FakeStorage();
  const mailer = new FakeMailer();
  const deps: Deps = {
    repo,
    rewardful,
    stripe,
    storage,
    mailer,
    logger: silentLogger,
    config: {
      appBaseUrl: 'https://app.nexusluma.test',
      supportEmail: 'support@nexusluma.test',
      trackedHosts: ['app.nexusluma.test', 'shop.example.com'],
      defaultCampaignId: 'camp_default',
      autoApproveAffiliates: true,
      downloadUrlTtlSeconds: 300,
      adminAlertEmails: ['ops@nexusluma.test'],
      ...overrides,
    },
  };
  rewardful.campaigns.set('camp_default', { id: 'camp_default', name: 'Default 40%', url: 'https://app.nexusluma.test', reward_type: 'percent', commission_percent: 40 });
  return { deps, repo, rewardful, stripe, storage, mailer };
}

export function addProduct(repo: MemoryRepo, patch: Partial<Product> = {}): Product {
  const id = patch.id ?? randomUUID();
  const p: Product = {
    id,
    name: 'Focus Workbook',
    slug: `focus-workbook-${id.slice(0, 6)}`,
    short_description: 'A workbook',
    transformation_description: 'Go from scattered to focused',
    full_description: 'Full description',
    category_id: randomUUID(),
    price_cents: 4900,
    currency: 'usd',
    commission_type: 'percentage',
    commission_value: 4000,
    commission_display: '40%',
    sales_page_url: 'https://app.nexusluma.test/offer/focus-workbook',
    checkout_configuration_id: null,
    image_url: 'https://cdn.example/img.png',
    status: 'published',
    featured: false,
    is_sample: false,
    rewardful_campaign_id: 'camp_default',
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
    rewardful_affiliate_id: null,
    rewardful_link_token: null,
    rewardful_campaign_id: null,
    status: 'pending',
    payout_setup_status: 'unknown',
    provisioning_status: 'not_started',
    last_provision_error: null,
    approved_at: null,
    ...patch,
  };
  repo.affiliates.set(affiliate.id, affiliate);
  return { user: { id: authId, email, emailConfirmed: true }, profile, affiliate };
}

export function paidSession(productId: string, overrides: Partial<Stripe.Checkout.Session> = {}): Stripe.Checkout.Session {
  return {
    id: 'cs_test_paid_1',
    object: 'checkout.session',
    mode: 'payment',
    payment_status: 'paid',
    amount_total: 4900,
    currency: 'usd',
    customer: 'cus_123',
    customer_details: { email: 'buyer@example.com', name: 'Buyer One' },
    payment_intent: 'pi_123',
    client_reference_id: '7f0a9b3c-1d2e-4f50-8a6b-9c0d1e2f3a4b',
    metadata: { product_id: productId, expected_amount_cents: '4900' },
    ...overrides,
  } as unknown as Stripe.Checkout.Session;
}

export function stripeEvent(id: string, type: string, object: unknown): Stripe.Event {
  return { id, type, object: 'event', data: { object } } as unknown as Stripe.Event;
}
