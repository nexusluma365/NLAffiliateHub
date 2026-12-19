import { createHash } from 'node:crypto';
import { z } from 'zod';

const bool = (def: 'true' | 'false') => z.enum(['true', 'false']).default(def);

const schema = z.object({
  APP_BASE_URL: z.string().url(),
  SUPABASE_URL: z.string().url(),
  SUPABASE_ANON_KEY: z.string().min(10),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(10),
  STRIPE_SECRET_KEY: z.string().regex(/^(sk|rk)_/, 'must start with sk_ or rk_'),
  STRIPE_WEBHOOK_SECRET: z.string().startsWith('whsec_'),
  /** Let Stripe Tax calculate and collect sales tax/VAT at checkout (requires Stripe Tax to be set up). */
  STRIPE_AUTOMATIC_TAX: bool('false'),
  /** Publishable key (pk_...). When set, Pay URLs open the on-site checkout page with Stripe Embedded Checkout. */
  STRIPE_PUBLISHABLE_KEY: z.string().regex(/^pk_/, 'must start with pk_').optional(),
  /** Pay affiliates through Stripe Connect Express accounts (requires Connect to be enabled in Stripe). */
  STRIPE_CONNECT_ENABLED: bool('false'),
  /** Signing secret of the Connect webhook endpoint (/api/webhooks/stripe-connect); enables bank-payout tracking. */
  STRIPE_CONNECT_WEBHOOK_SECRET: z.string().startsWith('whsec_').optional(),
  /** Country used when creating Connect Express accounts for affiliates (ISO 3166-1 alpha-2). */
  STRIPE_CONNECT_COUNTRY: z.string().regex(/^[A-Z]{2}$/).default('US'),
  /** Optional comma-separated extra hostnames that may host product sales pages. APP_BASE_URL's host is always allowed. */
  SALES_PAGE_HOSTS: z.string().optional(),
  /** Optional secret used to hash visitor IP addresses for click de-duplication (derived from the service key if unset). */
  TRACKING_HASH_SECRET: z.string().min(16).optional(),
  R2_ACCOUNT_ID: z.string().min(4),
  R2_ENDPOINT: z.string().url().optional(),
  R2_PRIVATE_BUCKET: z.string().min(3),
  R2_PUBLIC_BUCKET: z.string().min(3),
  R2_PUBLIC_BASE_URL: z.string().url(),
  R2_ACCESS_KEY_ID: z.string().min(8),
  R2_SECRET_ACCESS_KEY: z.string().min(8),
  DOWNLOAD_URL_TTL_SECONDS: z.coerce.number().int().min(30).max(3600).default(300),
  RESEND_API_KEY: z.string().min(8),
  EMAIL_FROM: z.string().min(5),
  SUPPORT_EMAIL: z.string().email(),
  /** Optional comma-separated recipients of critical operational alerts. Defaults to SUPPORT_EMAIL. */
  ADMIN_ALERT_EMAILS: z.string().optional(),
  AFFILIATE_AUTO_APPROVE: bool('true'),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
});

export type Env = z.infer<typeof schema>;

let cached: Env | null = null;

/** Validates configuration once; fails loudly (server-side only) with the missing variable names. */
export function getEnv(source: Record<string, string | undefined> = process.env): Env {
  if (cached && source === process.env) return cached;
  // Treat empty strings as unset so optional variables copied from .env.example do not fail validation.
  const cleaned = Object.fromEntries(Object.entries(source).filter(([, v]) => v !== undefined && v !== ''));
  const parsed = schema.safeParse(cleaned);
  if (!parsed.success) {
    const missing = parsed.error.issues.map((i) => i.path.join('.')).join(', ');
    throw new Error(`Invalid server configuration: ${missing}`);
  }
  if (source === process.env) cached = parsed.data;
  return parsed.data;
}

/** Hosts allowed to serve product sales pages: the app's own host plus SALES_PAGE_HOSTS. */
export function salesPageHosts(env: Pick<Env, 'APP_BASE_URL' | 'SALES_PAGE_HOSTS'>): string[] {
  const own = new URL(env.APP_BASE_URL).hostname.toLowerCase();
  const extra = (env.SALES_PAGE_HOSTS ?? '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
  return [...new Set([own, ...extra])];
}

export function adminAlertEmails(env: Pick<Env, 'ADMIN_ALERT_EMAILS' | 'SUPPORT_EMAIL'>): string[] {
  const list = (env.ADMIN_ALERT_EMAILS ?? '').split(',').map((e) => e.trim()).filter((e) => /^[^@\s]+@[^@\s]+$/.test(e));
  return list.length ? list : [env.SUPPORT_EMAIL];
}

export function trackingHashSecret(env: Pick<Env, 'TRACKING_HASH_SECRET' | 'SUPABASE_SERVICE_ROLE_KEY'>): string {
  return env.TRACKING_HASH_SECRET ?? createHash('sha256').update(`nl-click-salt:${env.SUPABASE_SERVICE_ROLE_KEY}`).digest('hex');
}
