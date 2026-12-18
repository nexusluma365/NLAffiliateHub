// Persistence boundary for server-side services. The production implementation
// (supabase.ts) uses the service-role client and the database functions in
// supabase/migrations; tests use the in-memory version (memory.ts), which mirrors them.
import type { AssetType } from '../../shared/schemas';

export type ProductStatus = 'draft' | 'ready_for_review' | 'published' | 'archived';

export interface Product {
  id: string;
  name: string;
  slug: string;
  short_description: string;
  format?: string;
  transformation_description: string;
  full_description: string;
  category_id: string | null;
  price_cents: number;
  currency: string;
  commission_type: 'percentage' | 'fixed';
  commission_value: number;
  commission_display: string;
  sales_page_url: string | null;
  /** Optional external thank-you page; customers are redirected there (with a short-lived access token) after payment. */
  thank_you_page_url?: string | null;
  checkout_configuration_id: string | null;
  image_url: string | null;
  status: ProductStatus;
  featured: boolean;
  is_sample: boolean;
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

export type AffiliateStatus = 'pending' | 'active' | 'suspended' | 'rejected';
export type PayoutMethod = 'none' | 'stripe_connect' | 'manual';

export interface Affiliate {
  id: string;
  user_id: string;
  /** Permanent public identifier used in tracking links, e.g. NL-AF-001234. Not a credential. */
  public_id: string;
  status: AffiliateStatus;
  status_reason: string | null;
  approved_at: string | null;
  payout_method: PayoutMethod;
  payout_email: string | null;
  stripe_connect_account_id: string | null;
  stripe_payouts_enabled: boolean;
}

export interface AffiliateProduct {
  id: string;
  affiliate_id: string;
  product_id: string;
  enrollment_status: 'active' | 'removed' | 'paused' | 'campaign_conflict';
  referral_url: string | null;
  selected_at?: string;
  removed_at?: string | null;
}

export interface ProgramSettings {
  attribution_window_days: number;
  commission_hold_days: number;
  max_products_per_affiliate: number;
  payout_minimum_cents: number;
  require_commission_review: boolean;
  /** Send Stripe Connect transfers automatically from the hourly job once balances are payable. */
  auto_payouts: boolean;
}

export interface Customer {
  id: string;
  email: string;
  full_name: string | null;
  stripe_customer_id: string | null;
  auth_user_id: string | null;
}

export type PaymentStatus = 'pending' | 'paid' | 'failed' | 'refunded' | 'partially_refunded' | 'disputed' | 'charged_back';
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
  checkout_id: string | null;
  affiliate_id: string | null;
  click_id: string | null;
  attribution_note: string | null;
  subtotal_cents: number | null;
  discount_cents: number;
  tax_cents: number;
  stripe_charge_id: string | null;
  stripe_fee_cents: number | null;
  net_amount_cents: number | null;
  dispute_status: 'open' | 'won' | 'lost' | null;
  dispute_amount_cents: number;
  dispute_fee_cents: number;
  paid_at: string | null;
  created_at?: string;
}

export type NewOrder = Omit<Order, 'id' | 'refunded_amount_cents' | 'created_at'>;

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

export interface CheckoutRecord {
  id: string;
  idempotency_key: string;
  stripe_checkout_session_id: string | null;
  checkout_url: string | null;
  product_id: string;
  affiliate_id: string | null;
  click_id: string | null;
  unit_amount_cents: number;
  currency: string;
  commission_type: 'percentage' | 'fixed';
  commission_value: number;
  status: 'creating' | 'open' | 'completed' | 'expired' | 'failed';
  last_error: string | null;
  expires_at: string | null;
  created_at?: string;
}

export interface ClickInput {
  slug: string;
  publicId: string;
  visitorId: string;
  ipHash: string | null;
  device: 'mobile' | 'tablet' | 'desktop' | 'unknown';
  referrerHost: string | null;
  params: Record<string, string>;
}

export interface ClickResult {
  product_id: string;
  product_slug: string;
  sales_page_url: string | null;
  /** null when no click was recorded (unknown affiliate or abuse limit). */
  click_id: string | null;
  eligible: boolean;
}

export type CommissionStatus = 'pending' | 'approved' | 'scheduled' | 'paid' | 'reversed';

export interface Commission {
  id: string;
  order_id: string;
  affiliate_id: string;
  product_id: string;
  click_id: string | null;
  basis_cents: number;
  commission_type: 'percentage' | 'fixed';
  commission_value: number;
  original_amount_cents: number;
  amount_cents: number;
  currency: string;
  status: CommissionStatus;
  hold_until: string | null;
  hold_reason: string | null;
  approved_at: string | null;
  paid_at: string | null;
  reversed_at: string | null;
  reversal_reason: string | null;
  payout_id: string | null;
  created_at?: string;
}

export interface NewCommission {
  order_id: string;
  affiliate_id: string;
  product_id: string;
  click_id: string | null;
  basis_cents: number;
  commission_type: 'percentage' | 'fixed';
  commission_value: number;
  amount_cents: number;
  currency: string;
  /** null = now + program_settings.commission_hold_days */
  hold_until: string | null;
}

export interface CommissionAdjustment {
  commission_id: string;
  previous_status: CommissionStatus;
  new_status: CommissionStatus;
  delta_cents: number;
}

export interface ApprovedCommission {
  commission_id: string;
  affiliate_id: string;
  product_id: string;
  amount_cents: number;
  currency: string;
}

export interface Payout {
  id: string;
  affiliate_id: string;
  amount_cents: number;
  currency: string;
  method: 'stripe_connect' | 'manual';
  status: 'processing' | 'paid' | 'failed' | 'canceled';
  stripe_transfer_id: string | null;
  external_reference: string | null;
  failure_reason: string | null;
  created_by: string | null;
  created_at?: string;
  paid_at: string | null;
  bank_payout_id?: string | null;
  bank_paid_at?: string | null;
}

export interface PayableBalance {
  affiliate_id: string;
  currency: string;
  available_cents: number;
}

export type NotificationKind =
  | 'welcome' | 'application_received' | 'approved' | 'sale_detected' | 'commission_earned' | 'commission_approved'
  | 'commission_reversed' | 'commission_adjusted' | 'commission_paid' | 'payout_sent' | 'payout_failed' | 'account_status';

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
  paidUnfulfilled: { id: string; product_id: string; fulfillment_status: string; created_at: string }[];
  stuckPayouts: { id: string; affiliate_id: string; method: string; amount_cents: number; created_at: string }[];
  failedPayouts: { id: string; affiliate_id: string; failure_reason: string | null; created_at: string }[];
  ordersMissingFees: number;
  syncStates: { key: string; last_synced_at: string | null; last_status: string | null; last_error: string | null }[];
  publishedProducts: { id: string; name: string; sales_page_url: string | null; deliverables: number; license_status: string | null; license_document_key: string | null }[];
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

/** Thrown by selectProduct when the database rejects a selection beyond the allowed maximum. */
export class SelectionLimitError extends Error {
  constructor(public max: number) {
    super(`selection_limit: at most ${max} products`);
    this.name = 'SelectionLimitError';
  }
}

export interface Repo {
  // idempotency
  beginWebhookEvent(provider: 'stripe' | 'stripe_connect', eventId: string, type: string, createdAt?: string | null): Promise<'new' | 'retry' | 'already_processed'>;
  finishWebhookEvent(provider: 'stripe' | 'stripe_connect', eventId: string, status: 'processed' | 'failed' | 'ignored', error?: string): Promise<void>;

  // catalog
  getProductById(id: string): Promise<Product | null>;
  getProductBySlug(slug: string): Promise<Product | null>;
  listPublishedProducts(filter: MarketplaceFilter): Promise<{ items: Product[]; total: number }>;
  getLicense(productId: string): Promise<ProductLicense | null>;
  listAssets(productId: string, type?: AssetType): Promise<ProductAsset[]>;
  getAsset(id: string): Promise<ProductAsset | null>;
  insertAsset(asset: Omit<ProductAsset, 'id'>): Promise<ProductAsset>;
  setProductStatus(id: string, status: ProductStatus): Promise<void>;
  /** True when the product has orders, checkouts, clicks or commissions (must be archived, not deleted). */
  productHasHistory(id: string): Promise<boolean>;
  deleteProduct(id: string): Promise<void>;
  getSettings(): Promise<ProgramSettings>;
  /** Admin-approved hosts for external sales and thank-you pages. */
  listApprovedDomains(): Promise<string[]>;
  /** Approve a sales/thank-you page host (no-op if already approved). */
  approveDomain(domain: string, note: string): Promise<void>;
  /** Record the product as owned by Nexus Luma (verified; no third-party document needed). */
  markLicenseOwned(productId: string): Promise<void>;

  // identity
  getProfileByAuthUser(authUserId: string): Promise<Profile | null>;
  getProfileById(id: string): Promise<Profile | null>;
  getAffiliateByProfile(profileId: string): Promise<Affiliate | null>;
  getAffiliateById(id: string): Promise<Affiliate | null>;
  getAffiliateByPublicId(publicId: string): Promise<Affiliate | null>;
  createAffiliate(profileId: string): Promise<Affiliate>;
  updateAffiliate(id: string, patch: Partial<Omit<Affiliate, 'id' | 'user_id' | 'public_id'>>): Promise<Affiliate>;
  listAffiliates(): Promise<Affiliate[]>;

  // product selections (max N active, enforced by the database)
  listEnrollments(affiliateId: string): Promise<AffiliateProduct[]>;
  getEnrollment(affiliateId: string, productId: string): Promise<AffiliateProduct | null>;
  /** Atomically select (or replace another selection with) a product. Throws SelectionLimitError. */
  selectProduct(affiliateId: string, productId: string, referralUrl: string, replaceProductId?: string | null): Promise<AffiliateProduct>;
  removeSelection(affiliateId: string, productId: string): Promise<boolean>;

  // tracking
  /** Records a referral click; null when the product does not exist or is not published. */
  recordClick(input: ClickInput): Promise<ClickResult | null>;
  /** Last eligible click inside the attribution window for this product (cookie visitor or click id). */
  resolveReferral(productId: string, visitorId: string | null, clickId: string | null): Promise<{ click_id: string; affiliate_id: string } | null>;

  // checkout snapshots
  /** Insert-or-return by idempotency_key. */
  createCheckout(row: Omit<CheckoutRecord, 'id' | 'created_at'>): Promise<{ checkout: CheckoutRecord; created: boolean }>;
  getCheckout(id: string): Promise<CheckoutRecord | null>;
  getCheckoutBySession(sessionId: string): Promise<CheckoutRecord | null>;
  updateCheckout(id: string, patch: Partial<CheckoutRecord>): Promise<void>;

  // commerce
  upsertCustomer(c: { email: string; full_name: string | null; stripe_customer_id: string | null }): Promise<Customer>;
  getCustomer(id: string): Promise<Customer | null>;
  getCustomerByEmail(email: string): Promise<Customer | null>;
  /** Insert-or-return by stripe_checkout_session_id. */
  upsertOrder(o: NewOrder): Promise<{ order: Order; created: boolean }>;
  getOrder(id: string): Promise<Order | null>;
  getOrderBySession(sessionId: string): Promise<Order | null>;
  getOrderByPaymentIntent(pi: string): Promise<Order | null>;
  updateOrder(id: string, patch: Partial<Order>): Promise<Order>;
  listOrdersMissingFees(limit: number): Promise<Order[]>;
  listOrdersByCustomer(customerId: string): Promise<Order[]>;

  /** Insert-or-return by order_id. */
  createEntitlement(e: Omit<Entitlement, 'id' | 'download_count' | 'revoked_at' | 'revoke_reason'>): Promise<{ entitlement: Entitlement; created: boolean }>;
  getEntitlementByOrder(orderId: string): Promise<Entitlement | null>;
  updateEntitlement(id: string, patch: Partial<Entitlement>): Promise<Entitlement>;
  /** Atomically increments when under the limit; returns false if the limit is reached. */
  consumeDownload(entitlementId: string, assetId: string): Promise<boolean>;

  // commission ledger (all money movements are append-only ledger entries)
  recordCommission(c: NewCommission): Promise<{ commission_id: string; created: boolean }>;
  /** Reduce to newAmountCents (0 = reverse). Idempotent. null when the order has no commission. */
  adjustCommission(orderId: string, newAmountCents: number, reason: string): Promise<CommissionAdjustment | null>;
  holdCommission(orderId: string, reason: string): Promise<void>;
  releaseCommissionHold(orderId: string): Promise<void>;
  approveDueCommissions(): Promise<ApprovedCommission[]>;
  approveCommission(commissionId: string): Promise<boolean>;
  getCommission(id: string): Promise<Commission | null>;
  getCommissionByOrder(orderId: string): Promise<Commission | null>;

  // payouts
  listPayableBalances(): Promise<PayableBalance[]>;
  createPayout(affiliateId: string, method: 'stripe_connect' | 'manual', currency: string, minimumCents: number, actor: string | null): Promise<Payout | null>;
  completePayout(payoutId: string, transferId: string | null, reference: string | null): Promise<boolean>;
  failPayout(payoutId: string, reason: string, canceled?: boolean): Promise<boolean>;
  getPayout(id: string): Promise<Payout | null>;
  listPayoutCommissions(payoutId: string): Promise<Commission[]>;

  // secure delivery after a verified payment (thank-you pages)
  createDeliveryToken(orderId: string, tokenHash: string, expiresAt: string): Promise<void>;
  /** Order id for an unexpired token hash, or null. */
  findDeliveryToken(tokenHash: string): Promise<{ order_id: string; expires_at: string } | null>;
  getAffiliateByConnectAccount(accountId: string): Promise<Affiliate | null>;
  /** Marks transferred (paid) Stripe payouts of this affiliate, transferred on or before `before`, as deposited to the bank. */
  markBankPayout(affiliateId: string, bankPayoutId: string, paidAt: string, before: string): Promise<number>;

  // ops
  setSyncState(key: string, status: 'ok' | 'error', error?: string): Promise<void>;
  audit(actorUserId: string | null, action: string, resourceType: string, resourceId: string | null, metadata?: Record<string, unknown>): Promise<void>;
  /** true = allowed */
  rateLimit(key: string, limit: number, windowSeconds: number): Promise<boolean>;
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
