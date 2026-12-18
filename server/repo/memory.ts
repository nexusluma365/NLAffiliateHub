// In-memory Repo used by the automated test suite. Mirrors the database's guarantees
// (unique session/order/entitlement/commission, the product-selection limit, the
// append-only commission ledger and payout settlement) as implemented by the SQL
// functions in supabase/migrations, which are tested separately by `npm run test:db`.
import { randomUUID } from 'node:crypto';
import { estimateCommissionCents } from '../../shared/money';
import {
  SelectionLimitError,
  type Affiliate,
  type AffiliateProduct,
  type ApprovedCommission,
  type CheckoutRecord,
  type ClickInput,
  type ClickResult,
  type Commission,
  type CommissionAdjustment,
  type Customer,
  type Entitlement,
  type HealthInputs,
  type MarketplaceFilter,
  type NewAlert,
  type NewCommission,
  type NewNotification,
  type NewOrder,
  type Order,
  type PayableBalance,
  type Payout,
  type Product,
  type ProductAsset,
  type ProductLicense,
  type Profile,
  type ProgramSettings,
  type Repo,
} from './types';

export interface MemoryClick {
  id: string;
  affiliate_id: string;
  product_id: string;
  visitor_id: string;
  ip_hash: string | null;
  device: string;
  is_unique: boolean;
  eligible: boolean;
  ineligible_reason: string | null;
  created_at: string;
}

export interface LedgerEntry {
  id: string;
  affiliate_id: string;
  commission_id: string;
  entry_type: 'commission' | 'adjustment' | 'reversal';
  amount_cents: number;
  currency: string;
  dedupe_key: string;
  payout_id: string | null;
}

export class MemoryRepo implements Repo {
  settings: ProgramSettings = { attribution_window_days: 30, commission_hold_days: 30, max_products_per_affiliate: 2, payout_minimum_cents: 2500, require_commission_review: false, auto_payouts: true };
  products = new Map<string, Product>();
  licenses = new Map<string, ProductLicense>();
  assets = new Map<string, ProductAsset>();
  profiles = new Map<string, Profile>();
  affiliates = new Map<string, Affiliate>();
  enrollments = new Map<string, AffiliateProduct>();
  clicks: MemoryClick[] = [];
  checkouts = new Map<string, CheckoutRecord>();
  customers = new Map<string, Customer>();
  orders = new Map<string, Order>();
  entitlements = new Map<string, Entitlement>();
  commissions = new Map<string, Commission>();
  ledger: LedgerEntry[] = [];
  payouts = new Map<string, Payout>();
  payoutItems: { payout_id: string; ledger_entry_id: string; commission_id: string; amount_cents: number }[] = [];
  webhookEvents = new Map<string, { status: string; type: string; attempts: number; error?: string; receivedAt: string }>();
  notifications: (NewNotification & { created_at: string; read_at: string | null })[] = [];
  alerts = new Map<string, NewAlert & { status: 'open' | 'resolved'; occurrences: number }>();
  auditLog: { actor: string | null; action: string; type: string; id: string | null; meta?: unknown }[] = [];
  downloads: { entitlementId: string; assetId: string }[] = [];
  syncState = new Map<string, { status: string; error?: string; lastSyncedAt?: string }>();
  contact: { name: string; email: string; message: string }[] = [];
  approvedDomains: string[] = [];
  deliveryTokens: { order_id: string; token_hash: string; expires_at: string }[] = [];
  /** Test hook: creation times for orders (health checks); defaults to now. */
  createdAt = new Map<string, string>();
  /** Test hook: clock used for click windows and hold periods. */
  clock: () => Date = () => new Date();
  private hits = new Map<string, number>();
  private seq = 1000;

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

  // ---------------------------------------------------------------- catalog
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
  async productHasHistory(id: string) {
    return [...this.orders.values()].some((o) => o.product_id === id) || [...this.checkouts.values()].some((c) => c.product_id === id)
      || this.clicks.some((c) => c.product_id === id) || [...this.commissions.values()].some((c) => c.product_id === id);
  }
  async deleteProduct(id: string) {
    this.products.delete(id);
    for (const [k, a] of this.assets) if (a.product_id === id) this.assets.delete(k);
    for (const [k, e] of this.enrollments) if (e.product_id === id) this.enrollments.delete(k);
  }
  async getSettings() {
    return { ...this.settings };
  }
  async listApprovedDomains() {
    return [...this.approvedDomains];
  }
  async approveDomain(domain: string) {
    if (!this.approvedDomains.includes(domain)) this.approvedDomains.push(domain);
  }
  async markLicenseOwned(productId: string) {
    this.licenses.set(productId, { product_id: productId, supplier_name: 'Nexus Luma LLC', license_type: 'owned', permitted_uses: 'Owned by Nexus Luma', license_document_key: null, verification_status: 'verified' });
  }

  // ---------------------------------------------------------------- identity
  async getProfileByAuthUser(authUserId: string) {
    return [...this.profiles.values()].find((p) => p.auth_user_id === authUserId) ?? null;
  }
  async getProfileById(id: string) {
    return this.profiles.get(id) ?? null;
  }
  async getAffiliateByProfile(profileId: string) {
    return [...this.affiliates.values()].find((a) => a.user_id === profileId) ?? null;
  }
  async getAffiliateById(id: string) {
    return this.affiliates.get(id) ?? null;
  }
  async getAffiliateByPublicId(publicId: string) {
    return [...this.affiliates.values()].find((a) => a.public_id === publicId.toUpperCase()) ?? null;
  }
  nextPublicId() {
    return `NL-AF-${String(++this.seq).padStart(6, '0')}`;
  }
  async createAffiliate(profileId: string) {
    const existing = await this.getAffiliateByProfile(profileId);
    if (existing) return existing;
    const row: Affiliate = {
      id: randomUUID(), user_id: profileId, public_id: this.nextPublicId(), status: 'pending', status_reason: null, approved_at: null,
      payout_method: 'none', payout_email: null, stripe_connect_account_id: null, stripe_payouts_enabled: false,
    };
    this.affiliates.set(row.id, row);
    return row;
  }
  async updateAffiliate(id: string, patch: Partial<Affiliate>) {
    const a = this.affiliates.get(id);
    if (!a) throw new Error('affiliate not found');
    Object.assign(a, patch);
    return a;
  }
  async listAffiliates() {
    return [...this.affiliates.values()];
  }

  // ---------------------------------------------------------------- selections
  async listEnrollments(affiliateId: string) {
    return [...this.enrollments.values()].filter((e) => e.affiliate_id === affiliateId);
  }
  async getEnrollment(affiliateId: string, productId: string) {
    return this.enrollments.get(`${affiliateId}:${productId}`) ?? null;
  }
  async selectProduct(affiliateId: string, productId: string, referralUrl: string, replaceProductId?: string | null) {
    const now = this.clock().toISOString();
    const active = (await this.listEnrollments(affiliateId)).filter((e) => e.enrollment_status === 'active');
    const existing = this.enrollments.get(`${affiliateId}:${productId}`);
    const replacing = replaceProductId && replaceProductId !== productId ? active.find((e) => e.product_id === replaceProductId) : undefined;
    const others = active.filter((e) => e.product_id !== productId && e !== replacing).length;
    if (existing?.enrollment_status !== 'active' && others >= this.settings.max_products_per_affiliate) {
      throw new SelectionLimitError(this.settings.max_products_per_affiliate);
    }
    if (replacing) Object.assign(replacing, { enrollment_status: 'removed', removed_at: now });
    const row: AffiliateProduct = {
      id: existing?.id ?? randomUUID(), affiliate_id: affiliateId, product_id: productId, enrollment_status: 'active', referral_url: referralUrl,
      selected_at: existing?.enrollment_status === 'active' ? existing.selected_at : now, removed_at: null,
    };
    this.enrollments.set(`${affiliateId}:${productId}`, row);
    return row;
  }
  async removeSelection(affiliateId: string, productId: string) {
    const e = this.enrollments.get(`${affiliateId}:${productId}`);
    if (!e || e.enrollment_status !== 'active') return false;
    e.enrollment_status = 'removed';
    e.removed_at = this.clock().toISOString();
    return true;
  }

  // ---------------------------------------------------------------- tracking
  async recordClick(i: ClickInput): Promise<ClickResult | null> {
    const product = [...this.products.values()].find((p) => p.slug === i.slug && p.status === 'published');
    if (!product) return null;
    const out: ClickResult = { product_id: product.id, product_slug: product.slug, sales_page_url: product.sales_page_url, click_id: null, eligible: false };
    const aff = await this.getAffiliateByPublicId(i.publicId);
    if (!aff) return out;
    const now = this.clock();
    if (i.ipHash && this.clicks.filter((c) => c.ip_hash === i.ipHash && now.getTime() - Date.parse(c.created_at) < 600_000).length >= 60) return out;
    let reason: string | null = null;
    if (aff.status !== 'active') reason = `affiliate_${aff.status}`;
    else if (product.is_sample) reason = 'sample_product';
    else if (this.enrollments.get(`${aff.id}:${product.id}`)?.enrollment_status !== 'active') reason = 'product_not_selected';
    const isUnique = !this.clicks.some((c) => c.visitor_id === i.visitorId && c.affiliate_id === aff.id && c.product_id === product.id && now.getTime() - Date.parse(c.created_at) < 86_400_000);
    const click: MemoryClick = {
      id: randomUUID(), affiliate_id: aff.id, product_id: product.id, visitor_id: i.visitorId, ip_hash: i.ipHash, device: i.device,
      is_unique: isUnique, eligible: reason === null, ineligible_reason: reason, created_at: now.toISOString(),
    };
    this.clicks.push(click);
    return { ...out, click_id: click.id, eligible: click.eligible };
  }
  async resolveReferral(productId: string, visitorId: string | null, clickId: string | null) {
    const now = this.clock().getTime();
    const windowMs = this.settings.attribution_window_days * 86_400_000;
    const match = this.clicks
      .filter((c) => c.product_id === productId && c.eligible && now - Date.parse(c.created_at) < windowMs)
      .filter((c) => (visitorId && c.visitor_id === visitorId) || (clickId && c.id === clickId))
      .filter((c) => this.affiliates.get(c.affiliate_id)?.status === 'active')
      // newest first; clicks in the same millisecond keep insertion order (the database uses microseconds)
      .map((c, i) => ({ c, i }))
      .sort((a, b) => b.c.created_at.localeCompare(a.c.created_at) || b.i - a.i)[0]?.c;
    return match ? { click_id: match.id, affiliate_id: match.affiliate_id } : null;
  }

  // ---------------------------------------------------------------- checkout
  async createCheckout(row: Omit<CheckoutRecord, 'id' | 'created_at'>) {
    const existing = [...this.checkouts.values()].find((c) => c.idempotency_key === row.idempotency_key);
    if (existing) return { checkout: existing, created: false };
    const c: CheckoutRecord = { ...row, id: randomUUID(), created_at: this.clock().toISOString() };
    this.checkouts.set(c.id, c);
    return { checkout: c, created: true };
  }
  async getCheckout(id: string) {
    return this.checkouts.get(id) ?? null;
  }
  async getCheckoutBySession(sessionId: string) {
    return [...this.checkouts.values()].find((c) => c.stripe_checkout_session_id === sessionId) ?? null;
  }
  async updateCheckout(id: string, patch: Partial<CheckoutRecord>) {
    const c = this.checkouts.get(id);
    if (c) Object.assign(c, patch);
  }

  // ---------------------------------------------------------------- commerce
  async upsertCustomer(c: { email: string; full_name: string | null; stripe_customer_id: string | null }) {
    const existing = await this.getCustomerByEmail(c.email);
    if (existing) {
      existing.stripe_customer_id = existing.stripe_customer_id ?? c.stripe_customer_id;
      existing.full_name = existing.full_name ?? c.full_name;
      return existing;
    }
    const row: Customer = { id: randomUUID(), auth_user_id: null, ...c, email: c.email.trim().toLowerCase() };
    this.customers.set(row.id, row);
    return row;
  }
  async getCustomer(id: string) {
    return this.customers.get(id) ?? null;
  }
  async getCustomerByEmail(email: string) {
    return [...this.customers.values()].find((x) => x.email.toLowerCase() === email.trim().toLowerCase()) ?? null;
  }
  async upsertOrder(o: NewOrder) {
    const existing = await this.getOrderBySession(o.stripe_checkout_session_id);
    if (existing) return { order: existing, created: false };
    const row: Order = { ...o, id: randomUUID(), refunded_amount_cents: 0, created_at: this.clock().toISOString() };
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
  async updateOrder(id: string, patch: Partial<Order>) {
    const o = this.orders.get(id);
    if (!o) throw new Error('order not found');
    Object.assign(o, patch);
    return o;
  }
  async listOrdersMissingFees(limit: number) {
    return [...this.orders.values()].filter((o) => o.stripe_fee_cents == null && o.stripe_payment_intent_id && o.payment_status !== 'pending' && o.payment_status !== 'failed').slice(0, limit);
  }
  async listOrdersByCustomer(customerId: string) {
    return [...this.orders.values()].filter((o) => o.customer_id === customerId);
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
    if (!e || e.status !== 'active') return false;
    if (e.expires_at && Date.parse(e.expires_at) <= this.clock().getTime()) return false;
    if (e.max_downloads != null && e.download_count >= e.max_downloads) return false;
    e.download_count++;
    this.downloads.push({ entitlementId, assetId });
    return true;
  }

  // ---------------------------------------------------------------- ledger
  async recordCommission(c: NewCommission) {
    const existing = await this.getCommissionByOrder(c.order_id);
    if (existing) return { commission_id: existing.id, created: false };
    const now = this.clock();
    const row: Commission = {
      id: randomUUID(), order_id: c.order_id, affiliate_id: c.affiliate_id, product_id: c.product_id, click_id: c.click_id,
      basis_cents: c.basis_cents, commission_type: c.commission_type, commission_value: c.commission_value,
      original_amount_cents: c.amount_cents, amount_cents: c.amount_cents, currency: c.currency.toLowerCase(), status: 'pending',
      hold_until: c.hold_until ?? new Date(now.getTime() + this.settings.commission_hold_days * 86_400_000).toISOString(),
      hold_reason: null, approved_at: null, paid_at: null, reversed_at: null, reversal_reason: null, payout_id: null, created_at: now.toISOString(),
    };
    this.commissions.set(row.id, row);
    this.ledger.push({ id: randomUUID(), affiliate_id: row.affiliate_id, commission_id: row.id, entry_type: 'commission', amount_cents: row.amount_cents, currency: row.currency, dedupe_key: `commission:${row.id}`, payout_id: null });
    return { commission_id: row.id, created: true };
  }
  async adjustCommission(orderId: string, newAmountCents: number, reason: string): Promise<CommissionAdjustment | null> {
    const c = await this.getCommissionByOrder(orderId);
    if (!c) return null;
    const previous = c.status;
    if (c.status === 'reversed' || newAmountCents >= c.amount_cents) return { commission_id: c.id, previous_status: previous, new_status: c.status, delta_cents: 0 };
    const target = Math.max(newAmountCents, 0);
    const delta = target - c.amount_cents;
    const reversed = newAmountCents <= 0;
    const key = `adjust:${c.id}:${target}`;
    if (this.ledger.some((l) => l.dedupe_key === key)) throw new Error('duplicate ledger key');
    this.ledger.push({ id: randomUUID(), affiliate_id: c.affiliate_id, commission_id: c.id, entry_type: reversed ? 'reversal' : 'adjustment', amount_cents: delta, currency: c.currency, dedupe_key: key, payout_id: null });
    c.amount_cents = target;
    if (reversed) Object.assign(c, { status: 'reversed', reversed_at: this.clock().toISOString(), reversal_reason: reason.slice(0, 200) });
    return { commission_id: c.id, previous_status: previous, new_status: c.status, delta_cents: delta };
  }
  async holdCommission(orderId: string, reason: string) {
    const c = await this.getCommissionByOrder(orderId);
    if (c && (c.status === 'pending' || c.status === 'approved') && !c.payout_id) Object.assign(c, { status: 'pending', hold_until: null, hold_reason: reason, approved_at: null });
  }
  async releaseCommissionHold(orderId: string) {
    const c = await this.getCommissionByOrder(orderId);
    if (c && c.status === 'pending' && c.hold_until === null) Object.assign(c, { hold_until: this.clock().toISOString(), hold_reason: null });
  }
  private orderPayable(orderId: string) {
    const o = this.orders.get(orderId);
    return Boolean(o && (o.payment_status === 'paid' || o.payment_status === 'partially_refunded'));
  }
  async approveDueCommissions(): Promise<ApprovedCommission[]> {
    if (this.settings.require_commission_review) return [];
    const now = this.clock().getTime();
    const out: ApprovedCommission[] = [];
    for (const c of this.commissions.values()) {
      if (c.status === 'pending' && c.hold_until && Date.parse(c.hold_until) <= now && this.orderPayable(c.order_id)) {
        Object.assign(c, { status: 'approved', approved_at: new Date(now).toISOString() });
        out.push({ commission_id: c.id, affiliate_id: c.affiliate_id, product_id: c.product_id, amount_cents: c.amount_cents, currency: c.currency });
      }
    }
    return out;
  }
  async approveCommission(id: string) {
    const c = this.commissions.get(id);
    if (!c || c.status !== 'pending' || !this.orderPayable(c.order_id)) return false;
    Object.assign(c, { status: 'approved', approved_at: this.clock().toISOString(), hold_until: c.hold_until ?? this.clock().toISOString(), hold_reason: null });
    return true;
  }
  async getCommission(id: string) {
    return this.commissions.get(id) ?? null;
  }
  async getCommissionByOrder(orderId: string) {
    return [...this.commissions.values()].find((c) => c.order_id === orderId) ?? null;
  }

  // ---------------------------------------------------------------- payouts
  /** Mirrors the payable_ledger_entries view. */
  payableEntries(affiliateId?: string) {
    const settled = (commissionId: string) => this.ledger.some((e) => e.commission_id === commissionId && e.entry_type === 'commission'
      && e.payout_id && ['processing', 'paid'].includes(this.payouts.get(e.payout_id)?.status ?? ''));
    return this.ledger.filter((l) => !l.payout_id && (!affiliateId || l.affiliate_id === affiliateId)).filter((l) => {
      const c = this.commissions.get(l.commission_id)!;
      return c.status === 'approved' || c.status === 'reversed' || settled(l.commission_id);
    });
  }
  async listPayableBalances(): Promise<PayableBalance[]> {
    const map = new Map<string, PayableBalance>();
    for (const e of this.payableEntries()) {
      const key = `${e.affiliate_id}:${e.currency}`;
      const b = map.get(key) ?? { affiliate_id: e.affiliate_id, currency: e.currency, available_cents: 0 };
      b.available_cents += e.amount_cents;
      map.set(key, b);
    }
    return [...map.values()];
  }
  async createPayout(affiliateId: string, method: 'stripe_connect' | 'manual', currency: string, minimumCents: number, actor: string | null) {
    if ([...this.payouts.values()].some((p) => p.affiliate_id === affiliateId && p.status === 'processing')) return null;
    const entries = this.payableEntries(affiliateId).filter((e) => e.currency === currency.toLowerCase());
    const total = entries.reduce((a, e) => a + e.amount_cents, 0);
    if (total <= 0 || total < minimumCents) return null;
    const payout: Payout = {
      id: randomUUID(), affiliate_id: affiliateId, amount_cents: total, currency: currency.toLowerCase(), method, status: 'processing',
      stripe_transfer_id: null, external_reference: null, failure_reason: null, created_by: actor, created_at: this.clock().toISOString(), paid_at: null,
    };
    this.payouts.set(payout.id, payout);
    for (const e of entries) {
      this.payoutItems.push({ payout_id: payout.id, ledger_entry_id: e.id, commission_id: e.commission_id, amount_cents: e.amount_cents });
      e.payout_id = payout.id;
      const c = this.commissions.get(e.commission_id)!;
      if (c.status === 'approved') Object.assign(c, { status: 'scheduled', payout_id: payout.id });
    }
    return payout;
  }
  async completePayout(payoutId: string, transferId: string | null, reference: string | null) {
    const p = this.payouts.get(payoutId);
    if (!p || p.status !== 'processing') return false;
    if (!transferId && !reference && !p.stripe_transfer_id && !p.external_reference) throw new Error('paid_requires_reference');
    Object.assign(p, { status: 'paid', paid_at: this.clock().toISOString(), stripe_transfer_id: transferId ?? p.stripe_transfer_id, external_reference: reference ?? p.external_reference });
    for (const c of this.commissions.values()) if (c.payout_id === payoutId && c.status === 'scheduled') Object.assign(c, { status: 'paid', paid_at: p.paid_at });
    return true;
  }
  async failPayout(payoutId: string, reason: string, canceled = false) {
    const p = this.payouts.get(payoutId);
    if (!p || p.status !== 'processing') return false;
    Object.assign(p, { status: canceled ? 'canceled' : 'failed', failure_reason: reason });
    for (const e of this.ledger) if (e.payout_id === payoutId) e.payout_id = null;
    for (const c of this.commissions.values()) {
      if (c.payout_id === payoutId) {
        if (c.status === 'scheduled') c.status = 'approved';
        c.payout_id = null;
      }
    }
    return true;
  }
  async getPayout(id: string) {
    return this.payouts.get(id) ?? null;
  }
  async listPayoutCommissions(payoutId: string) {
    const ids = new Set(this.payoutItems.filter((i) => i.payout_id === payoutId).map((i) => i.commission_id));
    return [...ids].map((id) => this.commissions.get(id)!).filter(Boolean);
  }

  // ---------------------------------------------------------------- delivery tokens / connect
  async createDeliveryToken(orderId: string, tokenHash: string, expiresAt: string) {
    if (this.deliveryTokens.some((t) => t.token_hash === tokenHash)) throw new Error('duplicate token');
    this.deliveryTokens.push({ order_id: orderId, token_hash: tokenHash, expires_at: expiresAt });
  }
  async findDeliveryToken(tokenHash: string) {
    const t = this.deliveryTokens.find((x) => x.token_hash === tokenHash && Date.parse(x.expires_at) > this.clock().getTime());
    return t ? { order_id: t.order_id, expires_at: t.expires_at } : null;
  }
  async getAffiliateByConnectAccount(accountId: string) {
    return [...this.affiliates.values()].find((a) => a.stripe_connect_account_id === accountId) ?? null;
  }
  async markBankPayout(affiliateId: string, bankPayoutId: string, paidAt: string, before: string) {
    let n = 0;
    for (const p of this.payouts.values()) {
      if (p.affiliate_id === affiliateId && p.method === 'stripe_connect' && p.status === 'paid' && !p.bank_paid_at && (p.paid_at ?? '') <= before) {
        Object.assign(p, { bank_payout_id: bankPayoutId, bank_paid_at: paidAt });
        n++;
      }
    }
    return n;
  }

  // ---------------------------------------------------------------- ops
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
  async getHealthInputs(now: Date): Promise<HealthInputs> {
    const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();
    const createdOf = (id: string) => this.createdAt.get(id) ?? now.toISOString();
    return {
      failedWebhooks: [...this.webhookEvents.entries()].filter(([, e]) => e.status === 'failed').map(([k, e]) => {
        const [provider, ...rest] = k.split(':');
        return { provider, external_event_id: rest.join(':'), event_type: e.type, attempts: e.attempts, last_error: e.error ?? null, received_at: e.receivedAt };
      }),
      paidUnfulfilled: [...this.orders.values()]
        .filter((o) => o.payment_status === 'paid' && (o.fulfillment_status === 'pending' || o.fulfillment_status === 'failed') && createdOf(o.id) < ago(15 * 60_000))
        .map((o) => ({ id: o.id, product_id: o.product_id, fulfillment_status: o.fulfillment_status, created_at: createdOf(o.id) })),
      stuckPayouts: [...this.payouts.values()].filter((p) => p.status === 'processing' && (p.created_at ?? '') < ago(7 * 86400_000))
        .map((p) => ({ id: p.id, affiliate_id: p.affiliate_id, method: p.method, amount_cents: p.amount_cents, created_at: p.created_at ?? '' })),
      failedPayouts: [...this.payouts.values()].filter((p) => p.status === 'failed')
        .map((p) => ({ id: p.id, affiliate_id: p.affiliate_id, failure_reason: p.failure_reason, created_at: p.created_at ?? '' })),
      ordersMissingFees: [...this.orders.values()].filter((o) => o.stripe_fee_cents == null && o.payment_status === 'paid' && createdOf(o.id) < ago(24 * 3600_000)).length,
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
