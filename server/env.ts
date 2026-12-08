import { z } from 'zod';

const schema = z.object({
  APP_BASE_URL: z.string().url(),
  SUPABASE_URL: z.string().url(),
  SUPABASE_ANON_KEY: z.string().min(10),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(10),
  STRIPE_SECRET_KEY: z.string().startsWith('sk_'),
  STRIPE_WEBHOOK_SECRET: z.string().startsWith('whsec_'),
  REWARDFUL_API_SECRET: z.string().min(8),
  REWARDFUL_WEBHOOK_SECRET: z.string().min(8),
  REWARDFUL_DEFAULT_CAMPAIGN_ID: z.string().optional(),
  /** Comma-separated hostnames whose pages load rw.js (affiliate links may only point here). */
  REWARDFUL_TRACKED_HOSTS: z.string().min(1),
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
  AFFILIATE_AUTO_APPROVE: z.enum(['true', 'false']).default('false'),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
});

export type Env = z.infer<typeof schema>;

let cached: Env | null = null;

/** Validates configuration once; fails loudly (server-side only) with the missing variable names. */
export function getEnv(source: Record<string, string | undefined> = process.env): Env {
  if (cached && source === process.env) return cached;
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const missing = parsed.error.issues.map((i) => i.path.join('.')).join(', ');
    throw new Error(`Invalid server configuration: ${missing}`);
  }
  if (source === process.env) cached = parsed.data;
  return parsed.data;
}

export function trackedHosts(env: Pick<Env, 'REWARDFUL_TRACKED_HOSTS'>): string[] {
  return env.REWARDFUL_TRACKED_HOSTS.split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
}

export function adminAlertEmails(env: Pick<Env, 'ADMIN_ALERT_EMAILS' | 'SUPPORT_EMAIL'>): string[] {
  const list = (env.ADMIN_ALERT_EMAILS ?? '').split(',').map((e) => e.trim()).filter((e) => /^[^@\s]+@[^@\s]+$/.test(e));
  return list.length ? list : [env.SUPPORT_EMAIL];
}
