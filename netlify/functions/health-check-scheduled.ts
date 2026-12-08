import type { Config } from '@netlify/functions';
import { runtime } from '../../server/runtime';
import { runHealthCheck } from '../../server/services/health';

// Hourly marketplace health check: raises/resolves System Health alerts (see server/services/health.ts).
export default async () => {
  const { deps } = runtime();
  try {
    deps.logger.info('scheduled health check complete', await runHealthCheck(deps));
  } catch (err) {
    deps.logger.error('scheduled health check failed', { err });
  }
};

export const config: Config = { schedule: '@hourly' };
