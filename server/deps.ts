import type { RewardfulClient } from './clients/rewardful';
import type { StripeGateway } from './clients/stripe';
import type { ObjectStorage } from './clients/r2';
import type { Mailer } from './clients/email';
import type { Logger } from './logger';
import type { Repo } from './repo/types';

export type RewardfulApi = Pick<
  RewardfulClient,
  'findAffiliateByEmail' | 'createAffiliate' | 'getAffiliate' | 'getSsoUrl' | 'listCampaigns' | 'getCampaign' | 'listCommissions' | 'listPayouts' | 'paginate'
>;

export interface AppConfig {
  appBaseUrl: string;
  supportEmail: string;
  trackedHosts: string[];
  defaultCampaignId?: string;
  autoApproveAffiliates: boolean;
  downloadUrlTtlSeconds: number;
  /** Recipients of critical operational alerts (ADMIN_ALERT_EMAILS, falling back to SUPPORT_EMAIL). */
  adminAlertEmails: string[];
}

export interface Deps {
  repo: Repo;
  stripe: StripeGateway;
  rewardful: RewardfulApi;
  storage: ObjectStorage;
  mailer: Mailer;
  logger: Logger;
  config: AppConfig;
  now?: () => Date;
}

export const nowOf = (d: Deps) => (d.now ? d.now() : new Date());
