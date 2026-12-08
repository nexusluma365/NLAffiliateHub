// Production Repo backed by Supabase (service-role client, server-side only).
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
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

export function createServiceClient(url: string, serviceRoleKey: string): SupabaseClient {
  return createClient(url, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
}

function must<T>(res: { data: T | null; error: { message: string; code?: string } | null }, ctx: string): T {
  if (res.error) throw new Error(`db ${ctx}: ${res.error.code ?? ''} ${res.error.message}`);
  return res.data as T;
}

function maybe<T>(res: { data: T | null; error: { message: string; code?: string } | null }, ctx: string): T | null {
  if (res.error) throw new Error(`db ${ctx}: ${res.error.code ?? ''} ${res.error.message}`);
  return res.data ?? null;
}

export class SupabaseRepo implements Repo {
  constructor(private db: SupabaseClient) {}

  async beginWebhookEvent(provider: 'stripe' | 'rewardful', eventId: string, type: string) {
    const ins = await this.db
      .from('webhook_events')
      .upsert({ provider, external_event_id: eventId, event_type: type }, { onConflict: 'provider,external_event_id', ignoreDuplicates: true })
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

  async finishWebhookEvent(provider: 'stripe' | 'rewardful', eventId: string, status: 'processed' | 'failed' | 'ignored', error?: string) {
    must(
      await this.db
        .from('webhook_events')
        .update({ processing_status: status, processed_at: new Date().toISOString(), last_error: error?.slice(0, 2000) ?? null })
        .eq('provider', provider)
        .eq('external_event_id', eventId),
      'webhook finish',
    );
  }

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

  async getProfileByAuthUser(authUserId: string) {
    return maybe<Profile>(await this.db.from('profiles').select('*').eq('auth_user_id', authUserId).maybeSingle(), 'profile');
  }
  async getAffiliateByProfile(profileId: string) {
    return maybe<Affiliate>(await this.db.from('affiliates').select('*').eq('user_id', profileId).maybeSingle(), 'affiliate');
  }
  async getAffiliateByRewardfulId(rid: string) {
    return maybe<Affiliate>(await this.db.from('affiliates').select('*').eq('rewardful_affiliate_id', rid).maybeSingle(), 'affiliate by rid');
  }
  async createAffiliate(profileId: string) {
    const ins = await this.db.from('affiliates').upsert({ user_id: profileId }, { onConflict: 'user_id', ignoreDuplicates: true }).select('*');
    if (ins.error) throw new Error(`db affiliate create: ${ins.error.message}`);
    return (ins.data?.[0] as Affiliate | undefined) ?? (await this.getAffiliateByProfile(profileId))!;
  }
  async listEnrollments(affiliateId: string) {
    return must<AffiliateProduct[]>(await this.db.from('affiliate_products').select('*').eq('affiliate_id', affiliateId), 'enrollments');
  }
  async updateAffiliate(id: string, patch: Partial<Affiliate>) {
    return must<Affiliate>(await this.db.from('affiliates').update(patch).eq('id', id).select('*').single(), 'affiliate update');
  }
  async getEnrollment(affiliateId: string, productId: string) {
    return maybe<AffiliateProduct>(
      await this.db.from('affiliate_products').select('*').eq('affiliate_id', affiliateId).eq('product_id', productId).maybeSingle(),
      'enrollment',
    );
  }
  async upsertEnrollment(row: Omit<AffiliateProduct, 'id'>) {
    return must<AffiliateProduct>(
      await this.db.from('affiliate_products').upsert(row, { onConflict: 'affiliate_id,product_id' }).select('*').single(),
      'enrollment upsert',
    );
  }

  async upsertCustomer(c: { email: string; full_name: string | null; stripe_customer_id: string | null }) {
    const email = c.email.trim().toLowerCase();
    const existing = maybe<Customer>(await this.db.from('customers').select('*').eq('email', email).maybeSingle(), 'customer');
    if (existing) {
      const patch: Partial<Customer> = {};
      if (!existing.stripe_customer_id && c.stripe_customer_id) patch.stripe_customer_id = c.stripe_customer_id;
      if (!existing.full_name && c.full_name) patch.full_name = c.full_name;
      if (Object.keys(patch).length === 0) return existing;
      return must<Customer>(await this.db.from('customers').update(patch).eq('id', existing.id).select('*').single(), 'customer update');
    }
    const ins = await this.db.from('customers').insert({ ...c, email }).select('*').single();
    if (ins.error?.code === '23505') {
      return must<Customer>(await this.db.from('customers').select('*').eq('email', email).single(), 'customer race');
    }
    return must<Customer>(ins, 'customer insert');
  }
  async getCustomer(id: string) {
    return maybe<Customer>(await this.db.from('customers').select('*').eq('id', id).maybeSingle(), 'customer by id');
  }
  async upsertOrder(o: Omit<Order, 'id' | 'refunded_amount_cents'>) {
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
  async getOrderByStripeCustomerId(customerId: string) {
    return maybe<Order>(await this.db.from('orders').select('*').eq('stripe_customer_id', customerId).maybeSingle(), 'order by stripe customer');
  }
  async getOrdersByReferral(r: string) {
    return must<Order[]>(
      await this.db.from('orders').select('*').eq('rewardful_referral_id', r).order('created_at', { ascending: true }),
      'orders by referral',
    );
  }
  async updateOrder(id: string, patch: Partial<Order>) {
    return must<Order>(await this.db.from('orders').update(patch).eq('id', id).select('*').single(), 'order update');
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

  async upsertAttribution(a: Attribution) {
    must(await this.db.from('referral_attributions').upsert(a, { onConflict: 'order_id' }), 'attribution upsert');
  }
  async getAttributionByOrder(orderId: string) {
    return maybe<Attribution>(await this.db.from('referral_attributions').select('*').eq('order_id', orderId).maybeSingle(), 'attribution');
  }
  async getCommissionSnapshot(id: string) {
    return maybe<CommissionSnapshot>(await this.db.from('commission_snapshots').select('*').eq('provider_commission_id', id).maybeSingle(), 'commission');
  }
  async upsertCommissionSnapshot(s: CommissionSnapshot) {
    must(await this.db.from('commission_snapshots').upsert(s, { onConflict: 'provider_commission_id' }), 'commission upsert');
  }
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

  async getAffiliateById(id: string) {
    return maybe<Affiliate>(await this.db.from('affiliates').select('*').eq('id', id).maybeSingle(), 'affiliate by id');
  }
  async getProfileById(id: string) {
    return maybe<Profile>(await this.db.from('profiles').select('*').eq('id', id).maybeSingle(), 'profile by id');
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
    const [hooks, attrs, unfulfilled, commissions, sync, products] = await Promise.all([
      this.db.from('webhook_events').select('provider, external_event_id, event_type, attempts, last_error, received_at')
        .eq('processing_status', 'failed').gte('received_at', ago(7 * 86400_000)).order('received_at', { ascending: false }).limit(200),
      this.db.from('referral_attributions').select('order_id, product_id, attribution_status, created_at')
        .in('attribution_status', ['submitted', 'unmatched']).lt('created_at', ago(24 * 3600_000)).gte('created_at', ago(30 * 86400_000)).limit(200),
      this.db.from('orders').select('id, product_id, fulfillment_status, created_at')
        .eq('payment_status', 'paid').in('fulfillment_status', ['pending', 'failed']).lt('created_at', ago(15 * 60_000)).limit(200),
      this.db.from('commission_snapshots').select('provider_commission_id, affiliate_id, order_id, product_id, status')
        .neq('status', 'reversed').or('affiliate_id.is.null,order_id.is.null').gte('last_synced_at', ago(30 * 86400_000)).limit(200),
      this.db.from('sync_state').select('key, last_synced_at, last_status, last_error'),
      this.db.from('products').select('id, name, sales_page_url, product_licenses(verification_status, license_document_key), product_assets(asset_type, verified)')
        .eq('status', 'published').eq('is_sample', false).limit(500),
    ]);
    for (const [name, r] of [['webhooks', hooks], ['attributions', attrs], ['orders', unfulfilled], ['commissions', commissions], ['sync', sync], ['products', products]] as const) {
      if (r.error) throw new Error(`db health ${name}: ${r.error.message}`);
    }
    type ProdRow = { id: string; name: string; sales_page_url: string | null;
      product_licenses: { verification_status: string; license_document_key: string | null } | { verification_status: string; license_document_key: string | null }[] | null;
      product_assets: { asset_type: string; verified: boolean }[] | null };
    return {
      failedWebhooks: (hooks.data ?? []) as HealthInputs['failedWebhooks'],
      staleAttributions: (attrs.data ?? []) as HealthInputs['staleAttributions'],
      paidUnfulfilled: (unfulfilled.data ?? []) as HealthInputs['paidUnfulfilled'],
      unmatchedCommissions: (commissions.data ?? []) as HealthInputs['unmatchedCommissions'],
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
