import type { Config } from '@netlify/functions';
import { runtime } from '../../server/runtime';
import { syncAllCommissions } from '../../server/services/commissions';

// Hourly reconciliation of Rewardful commissions and in-flight payouts into the local cache.
export default async () => {
  const { deps } = runtime();
  try {
    const result = await syncAllCommissions(deps);
    deps.logger.info('scheduled rewardful sync complete', result);
  } catch (err) {
    deps.logger.error('scheduled rewardful sync failed', { err });
  }
};

export const config: Config = { schedule: '@hourly' };
