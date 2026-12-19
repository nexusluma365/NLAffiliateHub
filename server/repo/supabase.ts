// Production Repo backed by Supabase (service-role client, server-side only).
// Multi-row financial operations run inside database functions (one transaction each);
// see supabase/migrations/20261210000000_first_party_affiliate_ledger.sql.
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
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

export function createServiceClient(url: string, serviceRoleKey: string): SupabaseClient {
  return createClient(url, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
}

type Res<T> = { data: T | null; error: { message: string; code?: string } | null };

function must<T>(res: Res<T>, ctx: string): T {
  if (res.error) throw new Error(`db ${ctx}: ${res.error.code ?? ''} ${res.error.message}`);
  return res.data as T;
}

function maybe<T>(res: Res<T>, ctx: string): T | null {
  if (res.error) throw new Error(`db ${ctx}: ${res.error.code ?? ''} ${res.error.message}`);
  return res.data ?? null;
}

const DEFAULT_SETTINGS: ProgramSettings = {
  attribution_window_days: 30, commission_hold_days: 30, max_products_per_affiliate: 2, payout_minimum_cents: 2500, require_commission_review: false, auto_payouts: true,
};

export class SupabaseRepo implements Repo {
  constructor(private db: SupabaseClient) {}

  async beginWebhookEvent(provider: 'stripe' | 'stripe_connect', eventId: string, type: string, createdAt?: string | null) {
    const ins = await this.db
      .from('webhook_events')
      .upsert({ provider, external_event_id: eventId, event_type: type, event_created_at: createdAt ?? null }, { onConflict: 'provider,external_event_id', ignoreDuplicates: true })
      .select('id');
    if (ins.error) throw new Error(`db webhook insert: ${ins.error.message}`);
    if (ins.data && ins.data.length > 0) return 'new' as const;
    const existing = must(
      await this.db.from('webhook_events').select('processing_status, attempts').eq('provider', provider).eq('external_event_id', eventId).single(),
      'webhook select',
    ) as { processing_status: string; attempts: number };
    if (existing.processing_status === 'processed' || existing.processing_status === 'ignored') return 'already_processed' as const;
    await this.db.from('webhook_events').update({ attempts: existing.attempts + 1 }).eq('provider', provider).eq('external_event_id', eventId);
    return 'retry' as const;
  }

  async finishWebhookEvent(provider: 'stripe' | 'stripe_connect', eventId: string, status: 'processed' | 'failed' | 'ignored', error?: string) {
    must(
      await this.db
        .from('webhook_events')
        .update({ processing_status: status, processed_at: new Date().toISOString(), last_error: error?.slice(0, 2000) ?? null })
        .eq('provider', provider)
        .eq('external_event_id', eventId),
      'webhook finish',
    );
  }

  // ---------------------------------------------------------------- catalog
  async getProductById(id: string) {
    return maybe<Product>(await this.db.from('products').select('*').eq('id', id).maybeSingle(), 'product by id');
  }
  async getProductBySlug(slug: string) {
    return maybe<Product>(await this.db.from('products').select('*').eq('slug', slug).maybeSingle(), 'product by slug');
  }
  async listPublishedProducts(f: MarketplaceFilter) {
    let q = this.db.from('products').select('*', { count: 'exact' }).eq('status', 'published');
    if (f.search) {
      const s = f.search.replace(/[^\p{L}\p{N} ]/gu, ' ').trim().slice(0, 80);
      if (s) q = q.or(`name.ilike.%${s}%,short_description.ilike.%${s}%,transformation_description.ilike.%${s}%`);
    }
    if (f.categoryId) q = q.eq('category_id', f.categoryId);
    if (f.minPriceCents != null) q = q.gte('price_cents', f.minPriceCents);
    if (f.maxPriceCents != null) q = q.lte('price_cents', f.maxPriceCents);
    if (f.minCommissionBps != null) q = q.eq('commission_type', 'percentage').gte('commission_value', f.minCommissionBps);
    if (f.featuredOnly) q = q.eq('featured', true);
    if (f.excludeSamples) q = q.eq('is_sample', false);
    if (f.commissionType) q = q.eq('commission_type', f.commissionType);
    if (f.minCommissionCents != null) q = q.gte('estimated_commission_cents', f.minCommissionCents);
    if (f.maxCommissionCents != null) q = q.lte('estimated_commission_cents', f.maxCommissionCents);
    const from = (f.page - 1) * f.pageSize;
    switch (f.sort ?? 'featured') {
      case 'newest':
        q = q.order('published_at', { ascending: false, nullsFirst: false });
        break;
      case 'price_asc':
        q = q.order('price_cents', { ascending: true });
        break;
      case 'price_desc':
        q = q.order('price_cents', { ascending: false });
        break;
      case 'commission_desc':
        q = q.order('estimated_commission_cents', { ascending: false });
        break;
      default:
        q = q.order('featured', { ascending: false }).order('is_sample', { ascending: true }).order('published_at', { ascending: false, nullsFirst: false });
    }
    const res = await q.order('id').range(from, from + f.pageSize - 1);
    if (res.error) throw new Error(`db marketplace: ${res.error.message}`);
    return { items: (res.data ?? []) as Product[], total: res.count ?? 0 };
  }
  async getLicense(productId: string) {
    return maybe<ProductLicense>(await this.db.from('product_licenses').select('*').eq('product_id', productId).maybeSingle(), 'license');
  }
  async listAssets(productId: string, type?: string) {
    let q = this.db.from('product_assets').select('*').eq('product_id', productId);
    if (type) q = q.eq('asset_type', type);
    return must<ProductAsset[]>(await q.order('created_at'), 'assets');
  }
  async getAsset(id: string) {
    return maybe<ProductAsset>(await this.db.from('product_assets').select('*').eq('id', id).maybeSingle(), 'asset');
  }
  async insertAsset(a: Omit<ProductAsset, 'id'>) {
    return must<ProductAsset>(await this.db.from('product_assets').insert(a).select('*').single(), 'asset insert');
  }
  async setProductStatus(id: string, status: Product['status']) {
    must(await this.db.from('products').update({ status }).eq('id', id), 'product status');
  }
  async productHasHistory(id: string) {
    for (const table of ['orders', 'checkout_sessions', 'referral_clicks', 'commissions']) {
      const r = await this.db.from(table).select('id', { count: 'exact', head: true }).eq('product_id', id);
      if (r.error) throw new Error(`db history ${table}: ${r.error.message}`);
      if ((r.count ?? 0) > 0) return true;
    }
    return false;
  }
  async deleteProduct(id: string) {
    must(await this.db.from('products').delete().eq('id', id), 'product delete');
  }
  async getSettings() {
    const row = maybe<ProgramSettings>(await this.db.from('program_settings').select('*').maybeSingle(), 'settings');
    return { ...DEFAULT_SETTINGS, ...(row ?? {}) };
  }

  async listApprovedDomains() {
    const rows = must<{ domain: string }[]>(await this.db.from('approved_domains').select('domain'), 'approved domains');
    return rows.map((r) => r.domain);
  }
  async approveDomain(domain: string, note: string) {
    const res = await this.db.from('approved_domains').upsert({ domain, note }, { onConflict: 'domain', ignoreDuplicates: true });
    if (res.error) throw new Error(`db approve domain: ${res.error.message}`);
  }
  async markLicenseOwned(productId: string) {
    const res = await this.db.from('product_licenses').upsert(
      { product_id: productId, supplier_name: 'Nexus Luma LLC', license_type: 'owned', permitted_uses: 'Owned by Nexus Luma', license_document_key: null, verification_status: 'verified', verified_at: new Date().toISOString() },
      { onConflict: 'product_id' },
    );
    if (res.error) throw new Error(`db mark license owned: ${res.error.message}`);
  }

  // ---------------------------------------------------------------- identity
  async getProfileByAuthUser(authUserId: string) {
    return maybe<Profile>(await this.db.from('profiles').select('*').eq('auth_user_id', authUserId).maybeSingle(), 'profile');
  }
  async getProfileById(id: string) {
    return maybe<Profile>(await this.db.from('profiles').select('*').eq('id', id).maybeSingle(), 'profile by id');
  }
  async getAffiliateByProfile(profileId: string) {
    return maybe<Affiliate>(await this.db.from('affiliates').select('*').eq('user_id', profileId).maybeSingle(), 'affiliate');
  }
  async getAffiliateById(id: string) {
    return maybe<Affiliate>(await this.db.from('affiliates').select('*').eq('id', id).maybeSingle(), 'affiliate by id');
  }
  async getAffiliateByPublicId(publicId: string) {
    return maybe<Affiliate>(await this.db.from('affiliates').select('*').eq('public_id', publicId.toUpperCase()).maybeSingle(), 'affiliate by public id');
  }
  async createAffiliate(profileId: string) {
    const ins = await this.db.from('affiliates').upsert({ user_id: profileId }, { onConflict: 'user_id', ignoreDuplicates: true }).select('*');
    if (ins.error) throw new Error(`db affiliate create: ${ins.error.message}`);
    return (ins.data?.[0] as Affiliate | undefined) ?? (await this.getAffiliateByProfile(profileId))!;
  }
  async updateAffiliate(id: string, patch: Partial<Affiliate>) {
    return must<Affiliate>(await this.db.from('affiliates').update(patch).eq('id', id).select('*').single(), 'affiliate update');
  }
  async listAffiliates() {
    return must<Affiliate[]>(await this.db.from('affiliates').select('*').limit(10_000), 'affiliates');
  }

  // ---------------------------------------------------------------- selections
  async listEnrollments(affiliateId: string) {
    return must<AffiliateProduct[]>(await this.db.from('affiliate_products').select('*').eq('affiliate_id', affiliateId), 'enrollments');
  }
  async getEnrollment(affiliateId: string, productId: string) {
    return maybe<AffiliateProduct>(
      await this.db.from('affiliate_products').select('*').eq('affiliate_id', affiliateId).eq('product_id', productId).maybeSingle(),
      'enrollment',
    );
  }
  async selectProduct(affiliateId: string, productId: string, referralUrl: string, replaceProductId?: string | null) {
    const res = await this.db.rpc('select_affiliate_product', {
      p_affiliate_id: affiliateId, p_product_id: productId, p_referral_url: referralUrl, p_replace_product_id: replaceProductId ?? null,
    });
    if (res.error) {
      if (res.error.message.includes('selection_limit')) throw new SelectionLimitError((await this.getSettings()).max_products_per_affiliate);
      throw new Error(`db select product: ${res.error.message}`);
    }
    return res.data as AffiliateProduct;
  }
  async removeSelection(affiliateId: string, productId: string) {
    const res = must<{ id: string }[]>(
      await this.db.from('affiliate_products').update({ enrollment_status: 'removed', removed_at: new Date().toISOString() })
        .eq('affiliate_id', affiliateId).eq('product_id', productId).eq('enrollment_status', 'active').select('id'),
      'remove selection',
    );
    return res.length > 0;
  }

  // ---------------------------------------------------------------- tracking
  async recordClick(i: ClickInput) {
    const res = await this.db.rpc('record_referral_click', {
      p_slug: i.slug, p_public_id: i.publicId, p_visitor_id: i.visitorId, p_ip_hash: i.ipHash, p_device: i.device,
      p_referrer_host: i.referrerHost, p_params: i.params,
    });
    if (res.error) throw new Error(`db record click: ${res.error.message}`);
    const row = (res.data as ClickResult[] | null)?.[0];
    return row ?? null;
  }
  async resolveReferral(productId: string, visitorId: string | null, clickId: string | null) {
    const res = await this.db.rpc('resolve_referral', { p_product_id: productId, p_visitor_id: visitorId, p_click_id: clickId });
    if (res.error) throw new Error(`db resolve referral: ${res.error.message}`);
    const row = (res.data as { click_id: string; affiliate_id: string }[] | null)?.[0];
    return row ? { click_id: row.click_id, affiliate_id: row.affiliate_id } : null;
  }

  // ---------------------------------------------------------------- checkout
  async createCheckout(row: Omit<CheckoutRecord, 'id' | 'created_at'>) {
    const ins = await this.db.from('checkout_sessions').insert(row).select('*').single();
    if (ins.error?.code === '23505') {
      const existing = must<CheckoutRecord>(await this.db.from('checkout_sessions').select('*').eq('idempotency_key', row.idempotency_key).single(), 'checkout existing');
      return { checkout: existing, created: false };
    }
    return { checkout: must<CheckoutRecord>(ins, 'checkout insert'), created: true };
  }
  async getCheckout(id: string) {
    return maybe<CheckoutRecord>(await this.db.from('checkout_sessions').select('*').eq('id', id).maybeSingle(), 'checkout');
  }
  async getCheckoutBySession(sessionId: string) {
    return maybe<CheckoutRecord>(await this.db.from('checkout_sessions').select('*').eq('stripe_checkout_session_id', sessionId).maybeSingle(), 'checkout by session');
  }
  async updateCheckout(id: string, patch: Partial<CheckoutRecord>) {
    must(await this.db.from('checkout_sessions').update(patch).eq('id', id), 'checkout update');
  }

  // ---------------------------------------------------------------- commerce
  async upsertCustomer(c: { email: string; full_name: string | null; stripe_customer_id: string | null }) {
    const email = c.email.trim().toLowerCase();
    const existing = await this.getCustomerByEmail(email);
    if (existing) {
      const patch: Partial<Customer> = {};
      if (!existing.stripe_customer_id && c.stripe_customer_id) patch.stripe_customer_id = c.stripe_customer_id;
      if (!existing.full_name && c.full_name) patch.full_name = c.full_name;
      if (Object.keys(patch).length === 0) return existing;
      const upd = await this.db.from('customers').update(patch).eq('id', existing.id).select('*').single();
      // stripe_customer_id is unique: a second Stripe customer for the same email keeps the first link.
      if (upd.error?.code === '23505') return existing;
      return must<Customer>(upd, 'customer update');
    }
    const ins = await this.db.from('customers').insert({ ...c, email }).select('*').single();
    if (ins.error?.code === '23505') {
      return (await this.getCustomerByEmail(email)) ?? must<Customer>(await this.db.from('customers').insert({ ...c, email, stripe_customer_id: null }).select('*').single(), 'customer insert retry');
    }
    return must<Customer>(ins, 'customer insert');
  }
  async getCustomer(id: string) {
    return maybe<Customer>(await this.db.from('customers').select('*').eq('id', id).maybeSingle(), 'customer by id');
  }
  async getCustomerByEmail(email: string) {
    return maybe<Customer>(await this.db.from('customers').select('*').eq('email', email.trim().toLowerCase()).maybeSingle(), 'customer by email');
  }
  async upsertOrder(o: NewOrder) {
    const ins = await this.db.from('orders').insert(o).select('*').single();
    if (ins.error?.code === '23505') {
      const existing = await this.getOrderBySession(o.stripe_checkout_session_id);
      if (existing) return { order: existing, created: false };
    }
    return { order: must<Order>(ins, 'order insert'), created: true };
  }
  async getOrder(id: string) {
    return maybe<Order>(await this.db.from('orders').select('*').eq('id', id).maybeSingle(), 'order');
  }
  async getOrderBySession(s: string) {
    return maybe<Order>(await this.db.from('orders').select('*').eq('stripe_checkout_session_id', s).maybeSingle(), 'order by session');
  }
  async getOrderByPaymentIntent(pi: string) {
    return maybe<Order>(await this.db.from('orders').select('*').eq('stripe_payment_intent_id', pi).maybeSingle(), 'order by pi');
  }
  async updateOrder(id: string, patch: Partial<Order>) {
    return must<Order>(await this.db.from('orders').update(patch).eq('id', id).select('*').single(), 'order update');
  }
  async listOrdersMissingFees(limit: number) {
    return must<Order[]>(
      await this.db.from('orders').select('*').is('stripe_fee_cents', null).not('stripe_payment_intent_id', 'is', null)
        .in('payment_status', ['paid', 'partially_refunded', 'refunded', 'disputed', 'charged_back']).order('created_at').limit(limit),
      'orders missing fees',
    );
  }
  async listOrdersByCustomer(customerId: string) {
    return must<Order[]>(await this.db.from('orders').select('*').eq('customer_id', customerId).order('created_at', { ascending: false }).limit(50), 'orders by customer');
  }

  async createEntitlement(e: Omit<Entitlement, 'id' | 'download_count' | 'revoked_at' | 'revoke_reason'>) {
    const ins = await this.db.from('download_entitlements').insert(e).select('*').single();
    if (ins.error?.code === '23505') {
      const existing = await this.getEntitlementByOrder(e.order_id);
      if (existing) return { entitlement: existing, created: false };
    }
    return { entitlement: must<Entitlement>(ins, 'entitlement insert'), created: true };
  }
  async getEntitlementByOrder(orderId: string) {
    return maybe<Entitlement>(await this.db.from('download_entitlements').select('*').eq('order_id', orderId).maybeSingle(), 'entitlement');
  }
  async updateEntitlement(id: string, patch: Partial<Entitlement>) {
    return must<Entitlement>(await this.db.from('download_entitlements').update(patch).eq('id', id).select('*').single(), 'entitlement update');
  }
  async consumeDownload(entitlementId: string, assetId: string) {
    const res = await this.db.rpc('consume_download', { p_entitlement_id: entitlementId, p_asset_id: assetId });
    if (res.error) throw new Error(`db consume_download: ${res.error.message}`);
    return res.data === true;
  }

  // ---------------------------------------------------------------- ledger
  async recordCommission(c: NewCommission) {
    const res = await this.db.rpc('record_commission', {
      p_order_id: c.order_id, p_affiliate_id: c.affiliate_id, p_product_id: c.product_id, p_click_id: c.click_id,
      p_basis_cents: c.basis_cents, p_commission_type: c.commission_type, p_commission_value: c.commission_value,
      p_amount_cents: c.amount_cents, p_currency: c.currency, p_hold_until: c.hold_until,
    });
    if (res.error) throw new Error(`db record commission: ${res.error.message}`);
    const row = (res.data as { commission_id: string; created: boolean }[])[0];
    return { commission_id: row.commission_id, created: row.created };
  }
  async adjustCommission(orderId: string, newAmountCents: number, reason: string) {
    const res = await this.db.rpc('adjust_commission', { p_order_id: orderId, p_new_amount: newAmountCents, p_reason: reason });
    if (res.error) throw new Error(`db adjust commission: ${res.error.message}`);
    return ((res.data as CommissionAdjustment[] | null) ?? [])[0] ?? null;
  }
  async holdCommission(orderId: string, reason: string) {
    const res = await this.db.rpc('hold_commission', { p_order_id: orderId, p_reason: reason });
    if (res.error) throw new Error(`db hold commission: ${res.error.message}`);
  }
  async releaseCommissionHold(orderId: string) {
    const res = await this.db.rpc('release_commission_hold', { p_order_id: orderId });
    if (res.error) throw new Error(`db release hold: ${res.error.message}`);
  }
  async approveDueCommissions() {
    const res = await this.db.rpc('approve_due_commissions');
    if (res.error) throw new Error(`db approve due: ${res.error.message}`);
    return (res.data as ApprovedCommission[] | null) ?? [];
  }
  async approveCommission(commissionId: string) {
    const res = await this.db.rpc('approve_commission', { p_commission_id: commissionId });
    if (res.error) throw new Error(`db approve commission: ${res.error.message}`);
    return res.data === true;
  }
  async getCommission(id: string) {
    return maybe<Commission>(await this.db.from('commissions').select('*').eq('id', id).maybeSingle(), 'commission');
  }
  async getCommissionByOrder(orderId: string) {
    return maybe<Commission>(await this.db.from('commissions').select('*').eq('order_id', orderId).maybeSingle(), 'commission by order');
  }

  // ---------------------------------------------------------------- payouts
  async listPayableBalances() {
    const rows = must<{ affiliate_id: string; currency: string; amount_cents: number }[]>(
      await this.db.from('payable_ledger_entries').select('affiliate_id, currency, amount_cents').limit(100_000),
      'payable entries',
    );
    const map = new Map<string, PayableBalance>();
    for (const r of rows) {
      const key = `${r.affiliate_id}:${r.currency}`;
      const b = map.get(key) ?? { affiliate_id: r.affiliate_id, currency: r.currency, available_cents: 0 };
      b.available_cents += r.amount_cents;
      map.set(key, b);
    }
    return [...map.values()];
  }
  async createPayout(affiliateId: string, method: 'stripe_connect' | 'manual', currency: string, minimumCents: number, actor: string | null) {
    const res = await this.db.rpc('create_payout', { p_affiliate_id: affiliateId, p_method: method, p_currency: currency, p_minimum_cents: minimumCents, p_actor: actor });
    if (res.error) throw new Error(`db create payout: ${res.error.message}`);
    const p = res.data as Payout | null;
    return p && p.id ? p : null;
  }
  async completePayout(payoutId: string, transferId: string | null, reference: string | null) {
    const res = await this.db.rpc('complete_payout', { p_payout_id: payoutId, p_transfer_id: transferId, p_reference: reference });
    if (res.error) throw new Error(`db complete payout: ${res.error.message}`);
    return res.data === true;
  }
  async failPayout(payoutId: string, reason: string, canceled = false) {
    const res = await this.db.rpc('fail_payout', { p_payout_id: payoutId, p_reason: reason, p_canceled: canceled });
    if (res.error) throw new Error(`db fail payout: ${res.error.message}`);
    return res.data === true;
  }
  async getPayout(id: string) {
    return maybe<Payout>(await this.db.from('payouts').select('*').eq('id', id).maybeSingle(), 'payout');
  }
  async listPayoutCommissions(payoutId: string) {
    const items = must<{ commission_id: string }[]>(await this.db.from('payout_items').select('commission_id').eq('payout_id', payoutId), 'payout items');
    const ids = [...new Set(items.map((i) => i.commission_id))];
    if (!ids.length) return [];
    return must<Commission[]>(await this.db.from('commissions').select('*').in('id', ids), 'payout commissions');
  }

  // ---------------------------------------------------------------- delivery tokens / connect
  async createDeliveryToken(orderId: string, tokenHash: string, expiresAt: string) {
    must(await this.db.from('delivery_access_tokens').insert({ order_id: orderId, token_hash: tokenHash, expires_at: expiresAt }), 'delivery token');
  }
  async findDeliveryToken(tokenHash: string) {
    return maybe<{ order_id: string; expires_at: string }>(
      await this.db.from('delivery_access_tokens').select('order_id, expires_at').eq('token_hash', tokenHash).gt('expires_at', new Date().toISOString()).maybeSingle(),
      'find delivery token',
    );
  }
  async getAffiliateByConnectAccount(accountId: string) {
    return maybe<Affiliate>(await this.db.from('affiliates').select('*').eq('stripe_connect_account_id', accountId).maybeSingle(), 'affiliate by connect');
  }
  async markBankPayout(affiliateId: string, bankPayoutId: string, paidAt: string, before: string) {
    const rows = must<{ id: string }[]>(
      await this.db.from('payouts').update({ bank_payout_id: bankPayoutId, bank_paid_at: paidAt })
        .eq('affiliate_id', affiliateId).eq('method', 'stripe_connect').eq('status', 'paid').is('bank_paid_at', null).lte('paid_at', before).select('id'),
      'mark bank payout',
    );
    return rows.length;
  }

  // ---------------------------------------------------------------- ops
  async setSyncState(key: string, status: 'ok' | 'error', error?: string) {
    const row: Record<string, unknown> = { key, last_status: status, last_error: error?.slice(0, 2000) ?? null };
    if (status === 'ok') row.last_synced_at = new Date().toISOString();
    must(await this.db.from('sync_state').upsert(row, { onConflict: 'key' }), 'sync state');
  }
  async audit(actor: string | null, action: string, type: string, id: string | null, metadata: Record<string, unknown> = {}) {
    must(await this.db.from('audit_logs').insert({ actor_user_id: actor, action, resource_type: type, resource_id: id, metadata }), 'audit');
  }
  async rateLimit(key: string, limit: number, windowSeconds: number) {
    const res = await this.db.rpc('hit_rate_limit', { p_key: key, p_limit: limit, p_window_seconds: windowSeconds });
    if (res.error) return true; // fail open on limiter errors; the action itself is still authorized
    return res.data === true;
  }
  async saveContactMessage(m: { name: string; email: string; message: string }) {
    must(await this.db.from('contact_messages').insert(m), 'contact');
  }
  async createNotification(n: NewNotification) {
    const res = await this.db.from('affiliate_notifications').upsert(n, { onConflict: 'dedupe_key', ignoreDuplicates: true }).select('id');
    if (res.error) throw new Error(`db notification: ${res.error.message}`);
    return (res.data?.length ?? 0) > 0;
  }
  async raiseAlert(a: NewAlert) {
    const res = await this.db.rpc('raise_system_alert', {
      p_key: a.dedupe_key, p_severity: a.severity, p_category: a.category, p_title: a.title,
      p_message: a.message, p_action: a.recommended_action, p_product: a.product_id ?? null, p_order: a.order_id ?? null,
    });
    if (res.error) throw new Error(`db raise alert: ${res.error.message}`);
    return res.data === true;
  }
  async resolveAlerts(keys: string[]) {
    if (!keys.length) return 0;
    const res = await this.db.rpc('resolve_system_alerts', { p_keys: keys });
    if (res.error) throw new Error(`db resolve alerts: ${res.error.message}`);
    return Number(res.data ?? 0);
  }
  async listOpenAlertKeys(prefix: string) {
    const rows = must<{ dedupe_key: string }[]>(
      await this.db.from('system_alerts').select('dedupe_key').eq('status', 'open').like('dedupe_key', `${prefix}%`).limit(1000),
      'open alerts',
    );
    return rows.map((r) => r.dedupe_key);
  }
  async getHealthInputs(now: Date): Promise<HealthInputs> {
    const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();
    const [hooks, unfulfilled, stuck, failed, missingFees, sync, products] = await Promise.all([
      this.db.from('webhook_events').select('provider, external_event_id, event_type, attempts, last_error, received_at')
        .eq('processing_status', 'failed').gte('received_at', ago(7 * 86400_000)).order('received_at', { ascending: false }).limit(200),
      this.db.from('orders').select('id, product_id, fulfillment_status, created_at')
        .eq('payment_status', 'paid').in('fulfillment_status', ['pending', 'failed']).lt('created_at', ago(15 * 60_000)).limit(200),
      this.db.from('payouts').select('id, affiliate_id, method, amount_cents, created_at')
        .eq('status', 'processing').lt('created_at', ago(7 * 86400_000)).limit(200),
      this.db.from('payouts').select('id, affiliate_id, failure_reason, created_at')
        .eq('status', 'failed').gte('created_at', ago(7 * 86400_000)).limit(200),
      this.db.from('orders').select('id', { count: 'exact', head: true }).is('stripe_fee_cents', null)
        .in('payment_status', ['paid', 'partially_refunded']).lt('created_at', ago(24 * 3600_000)),
      this.db.from('sync_state').select('key, last_synced_at, last_status, last_error'),
      this.db.from('products').select('id, name, sales_page_url, product_licenses(verification_status, license_document_key), product_assets(asset_type, verified)')
        .eq('status', 'published').eq('is_sample', false).limit(500),
    ]);
    for (const [name, r] of [['webhooks', hooks], ['orders', unfulfilled], ['stuck payouts', stuck], ['failed payouts', failed], ['fees', missingFees], ['sync', sync], ['products', products]] as const) {
      if (r.error) throw new Error(`db health ${name}: ${r.error.message}`);
    }
    type ProdRow = { id: string; name: string; sales_page_url: string | null;
      product_licenses: { verification_status: string; license_document_key: string | null } | { verification_status: string; license_document_key: string | null }[] | null;
      product_assets: { asset_type: string; verified: boolean }[] | null };
    return {
      failedWebhooks: (hooks.data ?? []) as HealthInputs['failedWebhooks'],
      paidUnfulfilled: (unfulfilled.data ?? []) as HealthInputs['paidUnfulfilled'],
      stuckPayouts: (stuck.data ?? []) as HealthInputs['stuckPayouts'],
      failedPayouts: (failed.data ?? []) as HealthInputs['failedPayouts'],
      ordersMissingFees: missingFees.count ?? 0,
      syncStates: (sync.data ?? []) as HealthInputs['syncStates'],
      publishedProducts: ((products.data ?? []) as unknown as ProdRow[]).map((p) => {
        const lic = Array.isArray(p.product_licenses) ? p.product_licenses[0] : p.product_licenses;
        return {
          id: p.id, name: p.name, sales_page_url: p.sales_page_url,
          deliverables: (p.product_assets ?? []).filter((a) => a.asset_type === 'deliverable' && a.verified).length,
          license_status: lic?.verification_status ?? null, license_document_key: lic?.license_document_key ?? null,
        };
      }),
    };
  }
}
