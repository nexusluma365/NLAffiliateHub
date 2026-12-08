// In-memory Repo used by the automated test suite. Mirrors the database's
// uniqueness guarantees (session id, order -> entitlement, webhook event id).
import { randomUUID } from 'node:crypto';
import { estimateCommissionCents } from '../../shared/money';
import type {
  Affiliate,
  AffiliateProduct,
  Attribution,
  CommissionSnapshot,
  Customer,
  Entitlement,
  HealthInputs,
  MarketplaceFilter,
  NewAlert,
  NewNotification,
  Order,
  Product,
  ProductAsset,
  ProductLicense,
  Profile,
  Repo,
} from './types';

export class MemoryRepo implements Repo {
  products = new Map<string, Product>();
  licenses = new Map<string, ProductLicense>();
  assets = new Map<string, ProductAsset>();
  profiles = new Map<string, Profile>();
  affiliates = new Map<string, Affiliate>();
  enrollments = new Map<string, AffiliateProduct>();
  customers = new Map<string, Customer>();
  orders = new Map<string, Order>();
  entitlements = new Map<string, Entitlement>();
  attributions = new Map<string, Attribution>();
  commissions = new Map<string, CommissionSnapshot>();
  webhookEvents = new Map<string, { status: string; type: string; attempts: number; error?: string; receivedAt: string }>();
  notifications: (NewNotification & { created_at: string; read_at: string | null })[] = [];
  alerts = new Map<string, NewAlert & { status: 'open' | 'resolved'; occurrences: number }>();
  auditLog: { actor: string | null; action: string; type: string; id: string | null; meta?: unknown }[] = [];
  downloads: { entitlementId: string; assetId: string }[] = [];
  syncState = new Map<string, { status: string; error?: string; lastSyncedAt?: string }>();
  contact: { name: string; email: string; message: string }[] = [];
  private hits = new Map<string, number>();

  async beginWebhookEvent(provider: string, eventId: string, type: string) {
    const key = `${provider}:${eventId}`;
    const existing = this.webhookEvents.get(key);
    if (!existing) {
      this.webhookEvents.set(key, { status: 'received', type, attempts: 1, receivedAt: new Date().toISOString() });
      return 'new' as const;
    }
    if (existing.status === 'processed' || existing.status === 'ignored') return 'already_processed' as const;
    existing.attempts++;
    return 'retry' as const;
  }
  async finishWebhookEvent(provider: string, eventId: string, status: string, error?: string) {
    const e = this.webhookEvents.get(`${provider}:${eventId}`);
    if (e) {
      e.status = status;
      e.error = error;
    }
  }

  async getProductById(id: string) {
    return this.products.get(id) ?? null;
  }
  async getProductBySlug(slug: string) {
    return [...this.products.values()].find((p) => p.slug === slug) ?? null;
  }
  async listPublishedProducts(f: MarketplaceFilter) {
    let items = [...this.products.values()].filter((p) => p.status === 'published');
    if (f.search) items = items.filter((p) => `${p.name} ${p.short_description}`.toLowerCase().includes(f.search!.toLowerCase()));
    if (f.categoryId) items = items.filter((p) => p.category_id === f.categoryId);
    if (f.minPriceCents != null) items = items.filter((p) => p.price_cents >= f.minPriceCents!);
    if (f.maxPriceCents != null) items = items.filter((p) => p.price_cents <= f.maxPriceCents!);
    if (f.minCommissionBps != null) items = items.filter((p) => p.commission_type === 'percentage' && p.commission_value >= f.minCommissionBps!);
    if (f.featuredOnly) items = items.filter((p) => p.featured);
    if (f.excludeSamples) items = items.filter((p) => !p.is_sample);
    if (f.commissionType) items = items.filter((p) => p.commission_type === f.commissionType);
    const est = (p: Product) => estimateCommissionCents(p.price_cents, p.commission_type, p.commission_value);
    if (f.minCommissionCents != null) items = items.filter((p) => est(p) >= f.minCommissionCents!);
    if (f.maxCommissionCents != null) items = items.filter((p) => est(p) <= f.maxCommissionCents!);
    const by: Record<string, (a: Product, b: Product) => number> = {
      featured: (a, b) => Number(b.featured) - Number(a.featured) || Number(a.is_sample) - Number(b.is_sample),
      newest: (a, b) => String(b.published_at ?? '').localeCompare(String(a.published_at ?? '')),
      price_asc: (a, b) => a.price_cents - b.price_cents,
      price_desc: (a, b) => b.price_cents - a.price_cents,
      commission_desc: (a, b) => est(b) - est(a),
    };
    items = [...items].sort(by[f.sort ?? 'featured']);
    const total = items.length;
    const start = (f.page - 1) * f.pageSize;
    return { items: items.slice(start, start + f.pageSize), total };
  }
  async getLicense(productId: string) {
    return this.licenses.get(productId) ?? null;
  }
  async listAssets(productId: string, type?: string) {
    return [...this.assets.values()].filter((a) => a.product_id === productId && (!type || a.asset_type === type));
  }
  async getAsset(id: string) {
    return this.assets.get(id) ?? null;
  }
  async insertAsset(a: Omit<ProductAsset, 'id'>) {
    if ([...this.assets.values()].some((x) => x.storage_key === a.storage_key)) throw new Error('duplicate storage_key');
    const row = { ...a, id: randomUUID() };
    this.assets.set(row.id, row);
    return row;
  }
  async setProductStatus(id: string, status: Product['status']) {
    const p = this.products.get(id);
    if (p) p.status = status;
  }

  async getProfileByAuthUser(authUserId: string) {
    return [...this.profiles.values()].find((p) => p.auth_user_id === authUserId) ?? null;
  }
  async getAffiliateByProfile(profileId: string) {
    return [...this.affiliates.values()].find((a) => a.user_id === profileId) ?? null;
  }
  async getAffiliateByRewardfulId(rid: string) {
    return [...this.affiliates.values()].find((a) => a.rewardful_affiliate_id === rid) ?? null;
  }
  async createAffiliate(profileId: string) {
    const existing = await this.getAffiliateByProfile(profileId);
    if (existing) return existing;
    const row: Affiliate = {
      id: randomUUID(), user_id: profileId, rewardful_affiliate_id: null, rewardful_link_token: null, rewardful_campaign_id: null,
      status: 'pending', payout_setup_status: 'unknown', provisioning_status: 'not_started', last_provision_error: null, approved_at: null,
    };
    this.affiliates.set(row.id, row);
    return row;
  }
  async listEnrollments(affiliateId: string) {
    return [...this.enrollments.values()].filter((e) => e.affiliate_id === affiliateId);
  }
  async updateAffiliate(id: string, patch: Partial<Affiliate>) {
    const a = this.affiliates.get(id);
    if (!a) throw new Error('affiliate not found');
    Object.assign(a, patch);
    return a;
  }
  async getEnrollment(affiliateId: string, productId: string) {
    return this.enrollments.get(`${affiliateId}:${productId}`) ?? null;
  }
  async upsertEnrollment(row: Omit<AffiliateProduct, 'id'>) {
    const key = `${row.affiliate_id}:${row.product_id}`;
    const existing = this.enrollments.get(key);
    const next = { ...(existing ?? { id: randomUUID() }), ...row } as AffiliateProduct;
    this.enrollments.set(key, next);
    return next;
  }

  async upsertCustomer(c: { email: string; full_name: string | null; stripe_customer_id: string | null }) {
    const existing = [...this.customers.values()].find((x) => x.email.toLowerCase() === c.email.toLowerCase());
    if (existing) {
      existing.stripe_customer_id = existing.stripe_customer_id ?? c.stripe_customer_id;
      existing.full_name = existing.full_name ?? c.full_name;
      return existing;
    }
    const row: Customer = { id: randomUUID(), auth_user_id: null, ...c };
    this.customers.set(row.id, row);
    return row;
  }
  async getCustomer(id: string) {
    return this.customers.get(id) ?? null;
  }
  async upsertOrder(o: Omit<Order, 'id' | 'refunded_amount_cents'>) {
    const existing = await this.getOrderBySession(o.stripe_checkout_session_id);
    if (existing) return { order: existing, created: false };
    const row: Order = { ...o, id: randomUUID(), refunded_amount_cents: 0 };
    this.orders.set(row.id, row);
    return { order: row, created: true };
  }
  async getOrder(id: string) {
    return this.orders.get(id) ?? null;
  }
  async getOrderBySession(s: string) {
    return [...this.orders.values()].find((o) => o.stripe_checkout_session_id === s) ?? null;
  }
  async getOrderByPaymentIntent(pi: string) {
    return [...this.orders.values()].find((o) => o.stripe_payment_intent_id === pi) ?? null;
  }
  async getOrderByStripeCustomerId(customerId: string) {
    return [...this.orders.values()].find((o) => o.stripe_customer_id === customerId) ?? null;
  }
  async getOrdersByReferral(r: string) {
    return [...this.orders.values()].filter((o) => o.rewardful_referral_id === r);
  }
  async updateOrder(id: string, patch: Partial<Order>) {
    const o = this.orders.get(id);
    if (!o) throw new Error('order not found');
    Object.assign(o, patch);
    return o;
  }

  async createEntitlement(e: Omit<Entitlement, 'id' | 'download_count' | 'revoked_at' | 'revoke_reason'>) {
    const existing = await this.getEntitlementByOrder(e.order_id);
    if (existing) return { entitlement: existing, created: false };
    const row: Entitlement = { ...e, id: randomUUID(), download_count: 0, revoked_at: null, revoke_reason: null };
    this.entitlements.set(row.id, row);
    return { entitlement: row, created: true };
  }
  async getEntitlementByOrder(orderId: string) {
    return [...this.entitlements.values()].find((e) => e.order_id === orderId) ?? null;
  }
  async updateEntitlement(id: string, patch: Partial<Entitlement>) {
    const e = this.entitlements.get(id);
    if (!e) throw new Error('entitlement not found');
    Object.assign(e, patch);
    return e;
  }
  async consumeDownload(entitlementId: string, assetId: string) {
    const e = this.entitlements.get(entitlementId);
    if (!e) return false;
    if (e.max_downloads != null && e.download_count >= e.max_downloads) return false;
    e.download_count++;
    this.downloads.push({ entitlementId, assetId });
    return true;
  }

  async upsertAttribution(a: Attribution) {
    this.attributions.set(a.order_id, { ...a });
  }
  async getAttributionByOrder(orderId: string) {
    return this.attributions.get(orderId) ?? null;
  }
  async getCommissionSnapshot(id: string) {
    return this.commissions.get(id) ?? null;
  }
  async upsertCommissionSnapshot(s: CommissionSnapshot) {
    this.commissions.set(s.provider_commission_id, { ...s });
  }
  async setSyncState(key: string, status: string, error?: string) {
    const prev = this.syncState.get(key);
    this.syncState.set(key, { status, error, lastSyncedAt: status === 'ok' ? new Date().toISOString() : prev?.lastSyncedAt });
  }
  async audit(actor: string | null, action: string, type: string, id: string | null, meta?: Record<string, unknown>) {
    this.auditLog.push({ actor, action, type, id, meta });
  }
  async rateLimit(key: string, limit: number) {
    const n = (this.hits.get(key) ?? 0) + 1;
    this.hits.set(key, n);
    return n <= limit;
  }
  async saveContactMessage(m: { name: string; email: string; message: string }) {
    this.contact.push(m);
  }

  async getAffiliateById(id: string) {
    return this.affiliates.get(id) ?? null;
  }
  async getProfileById(id: string) {
    return this.profiles.get(id) ?? null;
  }
  async createNotification(n: NewNotification) {
    if (this.notifications.some((x) => x.dedupe_key === n.dedupe_key)) return false;
    this.notifications.push({ ...n, created_at: new Date().toISOString(), read_at: null });
    return true;
  }
  async raiseAlert(a: NewAlert) {
    const prev = this.alerts.get(a.dedupe_key);
    if (!prev) {
      this.alerts.set(a.dedupe_key, { ...a, status: 'open', occurrences: 1 });
      return true;
    }
    const reopened = prev.status === 'resolved';
    Object.assign(prev, { ...a, status: 'open', occurrences: prev.occurrences + 1 });
    return reopened;
  }
  async resolveAlerts(keys: string[]) {
    let n = 0;
    for (const k of keys) {
      const a = this.alerts.get(k);
      if (a?.status === 'open') {
        a.status = 'resolved';
        n++;
      }
    }
    return n;
  }
  async listOpenAlertKeys(prefix: string) {
    return [...this.alerts.values()].filter((a) => a.status === 'open' && a.dedupe_key.startsWith(prefix)).map((a) => a.dedupe_key);
  }
  /** Test hook: creation times are not tracked per row in memory, so tests set them here. */
  createdAt = new Map<string, string>();
  async getHealthInputs(now: Date): Promise<HealthInputs> {
    const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();
    const createdOf = (id: string) => this.createdAt.get(id) ?? now.toISOString();
    return {
      failedWebhooks: [...this.webhookEvents.entries()].filter(([, e]) => e.status === 'failed').map(([k, e]) => {
        const [provider, ...rest] = k.split(':');
        return { provider, external_event_id: rest.join(':'), event_type: e.type, attempts: e.attempts, last_error: e.error ?? null, received_at: e.receivedAt };
      }),
      staleAttributions: [...this.attributions.values()]
        .filter((a) => (a.attribution_status === 'submitted' || a.attribution_status === 'unmatched') && createdOf(a.order_id) < ago(24 * 3600_000))
        .map((a) => ({ order_id: a.order_id, product_id: a.product_id, attribution_status: a.attribution_status, created_at: createdOf(a.order_id) })),
      paidUnfulfilled: [...this.orders.values()]
        .filter((o) => o.payment_status === 'paid' && (o.fulfillment_status === 'pending' || o.fulfillment_status === 'failed') && createdOf(o.id) < ago(15 * 60_000))
        .map((o) => ({ id: o.id, product_id: o.product_id, fulfillment_status: o.fulfillment_status, created_at: createdOf(o.id) })),
      unmatchedCommissions: [...this.commissions.values()]
        .filter((c) => c.status !== 'reversed' && (!c.affiliate_id || !c.order_id))
        .map((c) => ({ provider_commission_id: c.provider_commission_id, affiliate_id: c.affiliate_id, order_id: c.order_id, product_id: c.product_id, status: c.status })),
      syncStates: [...this.syncState.entries()].map(([key, v]) => ({ key, last_synced_at: v.lastSyncedAt ?? null, last_status: v.status, last_error: v.error ?? null })),
      publishedProducts: [...this.products.values()].filter((p) => p.status === 'published' && !p.is_sample).map((p) => {
        const lic = this.licenses.get(p.id);
        return {
          id: p.id, name: p.name, sales_page_url: p.sales_page_url,
          deliverables: [...this.assets.values()].filter((a) => a.product_id === p.id && a.asset_type === 'deliverable' && a.verified).length,
          license_status: lic?.verification_status ?? null, license_document_key: lic?.license_document_key ?? null,
        };
      }),
    };
  }
}
