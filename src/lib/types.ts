export interface Category { id: string; name: string; slug: string; description: string | null }

export interface ProductRow {
  id: string;
  name: string;
  slug: string;
  short_description: string;
  transformation_description: string;
  full_description: string;
  format?: string;
  category_id: string | null;
  price_cents: number;
  currency: string;
  commission_type: 'percentage' | 'fixed';
  commission_value: number;
  commission_display: string;
  sales_page_url: string | null;
  thank_you_page_url: string | null;
  checkout_configuration_id: string | null;
  image_url: string | null;
  status: 'draft' | 'ready_for_review' | 'published' | 'archived';
  featured: boolean;
  is_sample: boolean;
  marketing_headline: string | null;
  cta_text: string | null;
  target_audience: string | null;
  benefits: string[];
  promo_description: string | null;
  promo_image_url: string | null;
  affiliate_instructions: string | null;
  approved_claims: string[];
  email_templates: { subject: string; body: string }[];
  social_captions: string[];
  max_downloads: number | null;
  access_days: number | null;
  published_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface MarketplaceCard {
  id: string;
  slug: string;
  name: string;
  category_id: string | null;
  image_url: string | null;
  format?: string;
  transformation_description: string;
  short_description: string;
  price_cents: number;
  currency: string;
  commission_type: 'percentage' | 'fixed';
  commission_value: number;
  commission_display: string;
  estimated_commission_cents: number;
  featured: boolean;
  is_sample: boolean;
  published_at?: string | null;
  sales_page_url?: string | null;
}

export interface Enrollment {
  id: string;
  affiliate_id: string;
  product_id: string;
  enrollment_status: 'active' | 'removed' | 'paused' | 'campaign_conflict';
  referral_url: string | null;
  selected_at: string;
  removed_at: string | null;
  created_at: string;
}

export type CommissionStatus = 'pending' | 'approved' | 'scheduled' | 'paid' | 'reversed';

/** A commission as the affiliate sees it (no customer data). */
export interface CommissionRow {
  id: string;
  order_id: string;
  affiliate_id: string;
  product_id: string;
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
  created_at: string;
  products?: { name: string } | null;
}

export interface PayoutRow {
  id: string;
  affiliate_id: string;
  amount_cents: number;
  currency: string;
  method: 'stripe_connect' | 'manual';
  status: 'processing' | 'paid' | 'failed' | 'canceled';
  stripe_transfer_id: string | null;
  external_reference: string | null;
  failure_reason: string | null;
  created_at: string;
  paid_at: string | null;
  bank_payout_id?: string | null;
  bank_paid_at?: string | null;
}

export interface ProgramSettings {
  attribution_window_days: number;
  commission_hold_days: number;
  max_products_per_affiliate: number;
  payout_minimum_cents: number;
  require_commission_review: boolean;
  auto_payouts: boolean;
}

/** Result of the affiliate_dashboard_stats() database function. */
export interface DashboardStats {
  totals: {
    clicks: number; unique_clicks: number; orders: number; refunded_orders: number; gross_sales_cents: number;
    pending_cents: number; approved_cents: number; scheduled_cents: number; paid_cents: number;
    reversed_cents: number; available_cents: number; lifetime_cents: number;
  };
  products: { product_id: string; name: string; slug: string; selected: boolean; clicks: number; unique_clicks: number; orders: number; sales_cents: number; commission_cents: number }[];
  daily: { day: string; clicks: number; unique_clicks: number; orders: number; commission_cents: number }[];
  recent_clicks: { id: string; product_name: string; product_id: string; created_at: string; device: string; is_unique: boolean; eligible: boolean; referrer_host: string | null }[];
}

export interface AssetRow {
  id: string;
  product_id: string;
  asset_type: 'deliverable' | 'product_image' | 'promo_image' | 'marketing_resource' | 'license_document';
  storage_key: string;
  file_name: string;
  mime_type: string;
  file_size: number;
  verified: boolean;
  created_at: string;
}
