// Persistence boundary for server-side services. The production implementation
// (supabase.ts) uses the service-role client; tests use the in-memory version.
import type { CommissionUiStatus } from '../../shared/commissionStatus';
import type { AssetType } from '../../shared/schemas';

export type ProductStatus = 'draft' | 'ready_for_review' | 'published' | 'archived';

export interface Product {
  id: string;
  name: string;
  slug: string;
  short_description: string;
  transformation_description: string;
  full_description: string;
  category_id: string | null;
  price_cents: number;
  currency: string;
  commission_type: 'percentage' | 'fixed';
  commission_value: number;
  commission_display: string;
  sales_page_url: string | null;
  checkout_configuration_id: string | null;
  image_url: string | null;
  status: ProductStatus;
  featured: boolean;
  is_sample: boolean;
  rewardful_campaign_id: string | null;
  max_downloads: number | null;
  access_days: number | null;
  created_at?: string;
  published_at?: string | null;
}

export interface ProductLicense {
  product_id: string;
  supplier_name: string;
  license_type: string;
  permitted_uses: string;
  license_document_key: string | null;
  verification_status: 'unverified' | 'pending' | 'verified' | 'rejected';
}

export interface ProductAsset {
  id: string;
  product_id: string;
  asset_type: AssetType;
  storage_key: string;
  file_name: string;
  mime_type: string;
  file_size: number;
  verified: boolean;
}

export interface Profile {
  id: string;
  auth_user_id: string;
  full_name: string;
  email: string;
  role: 'affiliate' | 'admin' | 'customer';
  /** Opt-in for non-essential affiliate emails (commission activity). Defaults to true. */
  email_notifications?: boolean;
}

export interface Affiliate {
  id: string;
  user_id: string;
  rewardful_affiliate_id: string | null;
  rewardful_link_token: string | null;
  rewardful_campaign_id: string | null;
  status: 'pending' | 'active' | 'suspended' | 'rejected';
  payout_setup_status: 'unknown' | 'not_started' | 'complete';
  provisioning_status: 'not_started' | 'provisioned' | 'failed';
  last_provision_error: string | null;
  approved_at: string | null;
}

export interface AffiliateProduct {
  id: string;
  affiliate_id: string;
  product_id: string;
  enrollment_status: 'active' | 'campaign_conflict' | 'paused' | 'removed';
  referral_url: string | null;
  rewardful_campaign_id: string | null;
}

export interface Customer {
  id: string;
  email: string;
  full_name: string | null;
  stripe_customer_id: string | null;
  auth_user_id: string | null;
}

export type PaymentStatus = 'pending' | 'paid' | 'failed' | 'refunded' | 'partially_refunded' | 'disputed';
export type FulfillmentStatus = 'pending' | 'fulfilled' | 'revoked' | 'suspended' | 'failed';

export interface Order {
  id: string;
  customer_id: string | null;
  stripe_customer_id: string | null;
  product_id: string;
  stripe_checkout_session_id: string;
  stripe_payment_intent_id: string | null;
  amount_cents: number;
  currency: string;
  payment_status: PaymentStatus;
  fulfillment_status: FulfillmentStatus;
  refunded_amount_cents: number;
  rewardful_referral_id: string | null;
  created_at?: string;
}

export interface Entitlement {
  id: string;
  order_id: string;
  customer_id: string | null;
  product_id: string;
  status: 'active' | 'revoked' | 'suspended';
  access_token_hash: string;
  download_count: number;
  max_downloads: number | null;
  expires_at: string | null;
  revoked_at: string | null;
  revoke_reason: string | null;
}

export interface Attribution {
  order_id: string;
  affiliate_id: string | null;
  product_id: string;
  provider_referral_id: string;
  attribution_status: 'submitted' | 'confirmed' | 'unmatched' | 'reversed';
  /** Eligible sale amount (order total) — shown to the attributed affiliate. */
  sale_amount_cents?: number | null;
  currency?: string | null;
  /** 'checkout_candidate' = named by the sales page at checkout (unverified); 'rewardful' = authoritative. */
  attribution_source?: 'rewardful' | 'checkout_candidate';
  confirmed_at?: string | null;
}

export type NotificationKind =
  | 'welcome' | 'application_received' | 'approved' | 'sale_detected' | 'commission_earned'
  | 'commission_approved' | 'commission_reversed' | 'commission_paid' | 'account_status';

export interface NewNotification {
  affiliate_id: string;
  kind: NotificationKind;
  title: string;
  body: string;
  product_id?: string | null;
  dedupe_key: string;
}

export type AlertSeverity = 'info' | 'warning' | 'critical';

export interface NewAlert {
  dedupe_key: string;
  severity: AlertSeverity;
  category: string;
  title: string;
  message: string;
  recommended_action: string;
  product_id?: string | null;
  order_id?: string | null;
}

/** Raw facts the health monitor evaluates (see services/health.ts). */
export interface HealthInputs {
  failedWebhooks: { provider: string; external_event_id: string; event_type: string; attempts: number; last_error: string | null; received_at: string }[];
  staleAttributions: { order_id: string; product_id: string; attribution_status: string; created_at: string }[];
  paidUnfulfilled: { id: string; product_id: string; fulfillment_status: string; created_at: string }[];
  unmatchedCommissions: { provider_commission_id: string; affiliate_id: string | null; order_id: string | null; product_id: string | null; status: string }[];
  syncStates: { key: string; last_synced_at: string | null; last_status: string | null; last_error: string | null }[];
  publishedProducts: { id: string; name: string; sales_page_url: string | null; deliverables: number; license_status: string | null; license_document_key: string | null }[];
}

export interface CommissionSnapshot {
  provider_commission_id: string;
  affiliate_id: string | null;
  order_id: string | null;
  product_id: string | null;
  provider_affiliate_id: string | null;
  provider_sale_id: string | null;
  provider_payout_id: string | null;
  provider_state: string;
  amount_cents: number;
  currency: string;
  status: CommissionUiStatus;
  due_at: string | null;
  paid_at: string | null;
  voided_at: string | null;
  last_synced_at: string;
  /** Rewardful's created_at for the commission (≈ sale date). */
  provider_created_at?: string | null;
}

export type MarketplaceSort = 'featured' | 'newest' | 'price_asc' | 'price_desc' | 'commission_desc';

export interface MarketplaceFilter {
  search?: string;
  categoryId?: string;
  minPriceCents?: number;
  maxPriceCents?: number;
  minCommissionBps?: number;
  commissionType?: 'percentage' | 'fixed';
  minCommissionCents?: number;
  maxCommissionCents?: number;
  featuredOnly?: boolean;
  excludeSamples?: boolean;
  sort?: MarketplaceSort;
  page: number;
  pageSize: number;
}

export interface Repo {
  // idempotency
  beginWebhookEvent(provider: 'stripe' | 'rewardful', eventId: string, type: string): Promise<'new' | 'retry' | 'already_processed'>;
  finishWebhookEvent(provider: 'stripe' | 'rewardful', eventId: string, status: 'processed' | 'failed' | 'ignored', error?: string): Promise<void>;

  // catalog
  getProductById(id: string): Promise<Product | null>;
  getProductBySlug(slug: string): Promise<Product | null>;
  listPublishedProducts(filter: MarketplaceFilter): Promise<{ items: Product[]; total: number }>;
  getLicense(productId: string): Promise<ProductLicense | null>;
  listAssets(productId: string, type?: AssetType): Promise<ProductAsset[]>;
  getAsset(id: string): Promise<ProductAsset | null>;
  insertAsset(asset: Omit<ProductAsset, 'id'>): Promise<ProductAsset>;
  setProductStatus(id: string, status: ProductStatus): Promise<void>;

  // identity
  getProfileByAuthUser(authUserId: string): Promise<Profile | null>;
  getAffiliateByProfile(profileId: string): Promise<Affiliate | null>;
  getAffiliateByRewardfulId(rewardfulId: string): Promise<Affiliate | null>;
  createAffiliate(profileId: string): Promise<Affiliate>;
  updateAffiliate(id: string, patch: Partial<Affiliate>): Promise<Affiliate>;
  listEnrollments(affiliateId: string): Promise<AffiliateProduct[]>;
  getEnrollment(affiliateId: string, productId: string): Promise<AffiliateProduct | null>;
  upsertEnrollment(row: Omit<AffiliateProduct, 'id'>): Promise<AffiliateProduct>;

  // commerce
  upsertCustomer(c: { email: string; full_name: string | null; stripe_customer_id: string | null }): Promise<Customer>;
  getCustomer(id: string): Promise<Customer | null>;
  /** Insert-or-return by stripe_checkout_session_id. */
  upsertOrder(o: Omit<Order, 'id' | 'refunded_amount_cents'>): Promise<{ order: Order; created: boolean }>;
  getOrder(id: string): Promise<Order | null>;
  getOrderBySession(sessionId: string): Promise<Order | null>;
  getOrderByPaymentIntent(pi: string): Promise<Order | null>;
  getOrderByStripeCustomerId(customerId: string): Promise<Order | null>;
  getOrdersByReferral(referralId: string): Promise<Order[]>;
  updateOrder(id: string, patch: Partial<Order>): Promise<Order>;

  /** Insert-or-return by order_id. */
  createEntitlement(e: Omit<Entitlement, 'id' | 'download_count' | 'revoked_at' | 'revoke_reason'>): Promise<{ entitlement: Entitlement; created: boolean }>;
  getEntitlementByOrder(orderId: string): Promise<Entitlement | null>;
  updateEntitlement(id: string, patch: Partial<Entitlement>): Promise<Entitlement>;
  /** Atomically increments when under the limit; returns false if the limit is reached. */
  consumeDownload(entitlementId: string, assetId: string): Promise<boolean>;

  upsertAttribution(a: Attribution): Promise<void>;
  getAttributionByOrder(orderId: string): Promise<Attribution | null>;

  getCommissionSnapshot(providerCommissionId: string): Promise<CommissionSnapshot | null>;
  upsertCommissionSnapshot(s: CommissionSnapshot): Promise<void>;
  setSyncState(key: string, status: 'ok' | 'error', error?: string): Promise<void>;

  audit(actorUserId: string | null, action: string, resourceType: string, resourceId: string | null, metadata?: Record<string, unknown>): Promise<void>;
  /** true = allowed */
  rateLimit(key: string, limit: number, windowSeconds: number): Promise<boolean>;

  // phase 3: notifications, alerts, health
  getAffiliateById(id: string): Promise<Affiliate | null>;
  getProfileById(id: string): Promise<Profile | null>;
  /** Insert unless dedupe_key exists. true = created now (send the matching email only then). */
  createNotification(n: NewNotification): Promise<boolean>;
  /** Raise or re-raise an alert. true = newly opened (insert or reopen). */
  raiseAlert(a: NewAlert): Promise<boolean>;
  /** Resolve open alerts whose condition has cleared. Returns how many were resolved. */
  resolveAlerts(keys: string[]): Promise<number>;
  listOpenAlertKeys(prefix: string): Promise<string[]>;
  getHealthInputs(now: Date): Promise<HealthInputs>;
  saveContactMessage(m: { name: string; email: string; message: string }): Promise<void>;
}
