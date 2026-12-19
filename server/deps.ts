import type { StripeGateway } from './clients/stripe';
import type { ObjectStorage } from './clients/r2';
import type { Mailer } from './clients/email';
import type { Logger } from './logger';
import type { Repo } from './repo/types';

export interface AppConfig {
  appBaseUrl: string;
  supportEmail: string;
  /** Hostnames that may serve product sales pages (the app's own host is always included). */
  salesPageHosts: string[];
  autoApproveAffiliates: boolean;
  downloadUrlTtlSeconds: number;
  /** Recipients of critical operational alerts (ADMIN_ALERT_EMAILS, falling back to SUPPORT_EMAIL). */
  adminAlertEmails: string[];
  /** Secret mixed into visitor IP hashes (clicks never store raw IP addresses). */
  ipHashSecret: string;
  /** Stripe Tax at checkout. */
  automaticTax: boolean;
  /** Stripe publishable key; enables the on-site (embedded) checkout page. */
  stripePublishableKey?: string | null;
  /** Affiliate payouts through Stripe Connect Express. */
  connectEnabled: boolean;
  connectCountry: string;
}

export interface Deps {
  repo: Repo;
  stripe: StripeGateway;
  storage: ObjectStorage;
  mailer: Mailer;
  logger: Logger;
  config: AppConfig;
  now?: () => Date;
}

export const nowOf = (d: Deps) => (d.now ? d.now() : new Date());
export const baseUrl = (d: Deps) => d.config.appBaseUrl.replace(/\/$/, '');
