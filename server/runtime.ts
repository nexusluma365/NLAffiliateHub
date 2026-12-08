// Builds production dependencies from validated environment variables (server-side only).
import { adminAlertEmails, getEnv, trackedHosts, type Env } from './env';
import { RewardfulClient } from './clients/rewardful';
import { createStripeGateway } from './clients/stripe';
import { R2Storage } from './clients/r2';
import { ResendMailer } from './clients/email';
import { createLogger } from './logger';
import { createServiceClient, SupabaseRepo } from './repo/supabase';
import type { Deps } from './deps';

let cached: { env: Env; deps: Deps } | null = null;

export function runtime(): { env: Env; deps: Deps } {
  if (cached) return cached;
  const env = getEnv();
  const logger = createLogger({ service: 'nexus-luma' }, env.LOG_LEVEL);
  const deps: Deps = {
    repo: new SupabaseRepo(createServiceClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY)),
    stripe: createStripeGateway(env.STRIPE_SECRET_KEY, env.STRIPE_WEBHOOK_SECRET),
    rewardful: new RewardfulClient({ apiSecret: env.REWARDFUL_API_SECRET, logger }),
    storage: new R2Storage({
      accountId: env.R2_ACCOUNT_ID,
      endpoint: env.R2_ENDPOINT,
      accessKeyId: env.R2_ACCESS_KEY_ID,
      secretAccessKey: env.R2_SECRET_ACCESS_KEY,
      privateBucket: env.R2_PRIVATE_BUCKET,
      publicBucket: env.R2_PUBLIC_BUCKET,
      publicBaseUrl: env.R2_PUBLIC_BASE_URL,
    }),
    mailer: new ResendMailer(env.RESEND_API_KEY, env.EMAIL_FROM),
    logger,
    config: {
      appBaseUrl: env.APP_BASE_URL,
      supportEmail: env.SUPPORT_EMAIL,
      trackedHosts: trackedHosts(env),
      defaultCampaignId: env.REWARDFUL_DEFAULT_CAMPAIGN_ID || undefined,
      autoApproveAffiliates: env.AFFILIATE_AUTO_APPROVE === 'true',
      downloadUrlTtlSeconds: env.DOWNLOAD_URL_TTL_SECONDS,
      adminAlertEmails: adminAlertEmails(env),
    },
  };
  cached = { env, deps };
  return cached;
}
