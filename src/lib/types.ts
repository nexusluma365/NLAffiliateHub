export interface Category { id: string; name: string; slug: string; description: string | null }

export interface ProductRow {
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
  status: 'draft' | 'ready_for_review' | 'published' | 'archived';
  featured: boolean;
  is_sample: boolean;
  marketing_headline: string | null;
  cta_text: string | null;
  target_audience: string | null;
  benefits: string[];
  rewardful_campaign_id: string | null;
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
  enrollment_status: 'active' | 'campaign_conflict' | 'paused' | 'removed';
  referral_url: string | null;
  rewardful_campaign_id: string | null;
  created_at: string;
}

export interface CommissionRow {
  id: string;
  provider_commission_id: string;
  affiliate_id: string | null;
  order_id: string | null;
  product_id: string | null;
  amount_cents: number;
  currency: string;
  status: 'pending' | 'approved' | 'scheduled' | 'paid' | 'reversed';
  provider_state: string;
  due_at: string | null;
  paid_at: string | null;
  voided_at: string | null;
  last_synced_at: string;
  provider_created_at?: string | null;
  provider_payout_id?: string | null;
  products?: { name: string; commission_type?: 'percentage' | 'fixed'; commission_value?: number } | null;
}

/** An attributed sale as the affiliate sees it (no customer data). */
export interface SaleRow {
  id: string;
  order_id: string;
  product_id: string;
  attribution_status: 'submitted' | 'confirmed' | 'unmatched' | 'reversed';
  attribution_source: 'rewardful' | 'checkout_candidate';
  sale_amount_cents: number | null;
  currency: string | null;
  created_at: string;
  confirmed_at: string | null;
  products?: { name: string } | null;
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
