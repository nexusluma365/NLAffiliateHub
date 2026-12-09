import type { Config } from '@netlify/functions';
import { runtime } from '../../server/runtime';
import { runLedgerJobs } from '../../server/services/commissions';

// Hourly: approve commissions whose holding period ended, and backfill Stripe processing fees.
export default async () => {
  const { deps } = runtime();
  try {
    await runLedgerJobs(deps);
  } catch {
    // runLedgerJobs already logged and raised an alert
  }
};

export const config: Config = { schedule: '@hourly' };
