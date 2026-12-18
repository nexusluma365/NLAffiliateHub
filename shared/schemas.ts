import { DEFAULT_FORMAT, FORMAT_IDS } from './formats';
import { z } from 'zod';

export const PROMO_CHANNELS = [
  'blog_or_website',
  'email_list',
  'youtube',
  'instagram',
  'tiktok',
  'facebook',
  'x_twitter',
  'linkedin',
  'podcast',
  'paid_ads',
  'other',
] as const;

const optionalUrl = z
  .string()
  .trim()
  .max(300)
  .optional()
  .transform((v) => (v ? v : undefined))
  .refine((v) => !v || /^https?:\/\/[^\s]+$/i.test(v), 'Enter a full URL starting with https://');

export const affiliateSignupSchema = z
  .object({
    fullName: z.string().trim().min(2, 'Enter your full name').max(120),
    email: z.string().trim().toLowerCase().email('Enter a valid email'),
    password: z
      .string()
      .min(10, 'Use at least 10 characters')
      .max(128)
      .regex(/[A-Za-z]/, 'Include a letter')
      .regex(/[0-9]/, 'Include a number'),
    /** Optional: the form uses a show/hide toggle instead of a second password field. */
    confirmPassword: z.string().optional(),
    website: optionalUrl,
    /** Optional at signup (can be set later in Profile). */
    promoChannel: z.enum(PROMO_CHANNELS).optional().or(z.literal('').transform(() => undefined)),
    acceptTerms: z.literal(true, { errorMap: () => ({ message: 'Please accept the affiliate agreement to continue' }) }),
  })
  .refine((d) => d.confirmPassword === undefined || d.password === d.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  });
export type AffiliateSignupInput = z.infer<typeof affiliateSignupSchema>;

export const uuidSchema = z.string().uuid();
export const slugSchema = z
  .string()
  .trim()
  .min(2)
  .max(80)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Lowercase letters, numbers and dashes only');

export const PRODUCT_STATUSES = ['draft', 'ready_for_review', 'published', 'archived'] as const;

/** Admin product form. Money arrives already converted to integer cents / basis points. */
export const productInputSchema = z
  .object({
    name: z.string().trim().min(2).max(160),
    slug: slugSchema,
    category_id: z.string().uuid().nullable(),
    format: z.enum(FORMAT_IDS).default(DEFAULT_FORMAT),
    short_description: z.string().trim().max(300),
    transformation_description: z.string().trim().max(500),
    full_description: z.string().trim().max(20_000),
    image_url: z.string().url().nullable().or(z.literal('').transform(() => null)),
    price_cents: z.number().int().min(50, 'Minimum price is 0.50').max(10_000_000),
    currency: z.string().regex(/^[a-z]{3}$/).default('usd'),
    commission_type: z.enum(['percentage', 'fixed']),
    commission_value: z.number().int().min(0),
    commission_display: z.string().trim().max(120),
    featured: z.boolean(),
    sales_page_url: z.string().url().nullable().or(z.literal('').transform(() => null))
      .refine((v) => !v || /^https:\/\//i.test(v), 'Sales page must start with https://'),
    thank_you_page_url: z.string().url().nullable().or(z.literal('').transform(() => null))
      .refine((v) => !v || /^https:\/\//i.test(v), 'Thank-you page must start with https://').optional(),
    checkout_configuration_id: z
      .string()
      .trim()
      .regex(/^price_[A-Za-z0-9]+$/, 'Must be a Stripe Price ID (price_...)')
      .nullable()
      .or(z.literal('').transform(() => null)),
    marketing_headline: z.string().trim().max(200).nullable(),
    cta_text: z.string().trim().max(60).nullable(),
    target_audience: z.string().trim().max(1000).nullable(),
    benefits: z.array(z.string().trim().min(1).max(300)).max(20),
    promo_description: z.string().trim().max(2000).nullable(),
    promo_image_url: z.string().url().nullable().or(z.literal('').transform(() => null)),
    affiliate_instructions: z.string().trim().max(5000).nullable(),
    approved_claims: z.array(z.string().trim().min(1).max(300)).max(30),
    social_captions: z.array(z.string().trim().min(1).max(600)).max(30),
    email_templates: z
      .array(z.object({ subject: z.string().trim().min(1).max(200), body: z.string().trim().min(1).max(10_000) }))
      .max(20),
    max_downloads: z.number().int().positive().nullable(),
    access_days: z.number().int().positive().nullable(),
    status: z.enum(['draft', 'ready_for_review', 'archived']),
  })
  .superRefine((p, ctx) => {
    if (p.commission_type === 'percentage' && p.commission_value > 10_000) {
      ctx.addIssue({ code: 'custom', path: ['commission_value'], message: 'Percentage cannot exceed 100%' });
    }
    if (p.commission_type === 'fixed' && p.commission_value > p.price_cents) {
      ctx.addIssue({ code: 'custom', path: ['commission_value'], message: 'Fixed commission cannot exceed price' });
    }
  });
export type ProductInput = z.infer<typeof productInputSchema>;

export const licenseInputSchema = z.object({
  supplier_name: z.string().trim().max(200),
  license_type: z.string().trim().max(200),
  permitted_uses: z.string().trim().max(5000),
  verification_status: z.enum(['unverified', 'pending', 'verified', 'rejected']),
  notes: z.string().trim().max(5000).nullable(),
});

export const checkoutRequestSchema = z.object({
  slug: slugSchema,
  /** Signed click id from the sales page URL (?nlc=<uuid>.<signature>), used when the first-party cookie is unavailable. */
  clickId: z.string().max(120).regex(/^[0-9a-fA-F-]{36}\.[A-Za-z0-9_-]{10,40}$/).optional(),
  /** Random id generated per Buy button press; repeated submissions reuse the same Stripe session. */
  requestId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/).optional(),
  email: z.string().trim().toLowerCase().email().optional(),
});

export const selectProductSchema = z.object({
  productId: z.string().uuid(),
  /** Atomically replace this currently selected product. */
  replaceProductId: z.string().uuid().optional(),
});

export const removeProductSchema = z.object({ productId: z.string().uuid() });

export const payoutSettingsSchema = z.discriminatedUnion('method', [
  z.object({ method: z.literal('manual'), payoutEmail: z.string().trim().toLowerCase().email('Enter a valid payout email').max(200) }),
  z.object({
    method: z.literal('stripe_connect'),
    // ISO 3166-1 alpha-2 country of the affiliate's bank account. Defaults to the platform's country.
    country: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, 'Choose your country').optional(),
  }),
]);

export const ASSET_TYPES = ['deliverable', 'product_image', 'promo_image', 'marketing_resource', 'license_document'] as const;
export type AssetType = (typeof ASSET_TYPES)[number];

export const uploadRequestSchema = z.object({
  productId: z.string().uuid(),
  assetType: z.enum(ASSET_TYPES),
  fileName: z.string().trim().min(1).max(200),
  mimeType: z.string().trim().min(3).max(120),
  fileSize: z.number().int().positive(),
});

export const registerAssetSchema = z.object({
  productId: z.string().uuid(),
  assetType: z.enum(ASSET_TYPES),
  storageKey: z.string().min(5).max(400),
  fileName: z.string().trim().min(1).max(200),
});

export const registerExistingAssetSchema = z.object({
  productId: z.string().uuid(),
  assetType: z.enum(ASSET_TYPES),
  storageKey: z.string().trim().min(3).max(400),
  fileName: z.string().trim().min(1).max(200).optional(),
});

export const downloadRequestSchema = z.object({
  orderId: z.string().uuid().optional(),
  token: z.string().min(20).max(200).optional(),
  /** Short-lived access token issued after a verified payment (external thank-you pages). */
  accessToken: z.string().min(20).max(200).optional(),
  /** Stripe Checkout Session id from the thank-you page (valid for a short time after purchase). */
  sessionId: z.string().regex(/^cs_[A-Za-z0-9_]+$/).max(200).optional(),
  assetId: z.string().uuid().optional(),
}).refine((d) => d.orderId || d.accessToken, 'orderId or accessToken is required');

export const contactSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email(),
  message: z.string().trim().min(10).max(5000),
  // honeypot
  company: z.string().max(0).optional(),
});

export const onboardRequestSchema = z.object({
  productId: z.string().uuid().optional(),
});

export const recoverDownloadsSchema = z.object({
  email: z.string().trim().toLowerCase().email('Enter the email you used at checkout'),
});
