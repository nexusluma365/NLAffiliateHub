import type { Config } from '@netlify/functions';
import { getEnv } from '../../server/env';
import { createLogger } from '../../server/logger';
import { runtime } from '../../server/runtime';

// GET /api/health — public liveness/readiness probe for uptime monitors (UptimeRobot, Better Stack, …).
// Returns only booleans and timestamps: never configuration values or error details.
// 200 = configuration valid and database reachable; 503 = degraded.
export default async () => {
  const log = createLogger({ path: '/api/health' });
  const checks: Record<string, boolean> = { configuration: false, database: false, scheduled_jobs: false };
  try {
    getEnv();
    checks.configuration = true;
    const { deps } = runtime();
    await deps.repo.getSettings();
    checks.database = true;
    const inputs = await deps.repo.getHealthInputs(new Date());
    const job = inputs.syncStates.find((s) => s.key === 'ledger_jobs');
    checks.scheduled_jobs = Boolean(job?.last_synced_at && Date.now() - Date.parse(job.last_synced_at) < 3 * 3600_000);
  } catch (err) {
    log.warn('health probe degraded', { err });
  }
  const ok = checks.configuration && checks.database;
  return new Response(JSON.stringify({ status: ok ? (checks.scheduled_jobs ? 'ok' : 'degraded') : 'down', checks, time: new Date().toISOString() }), {
    status: ok ? 200 : 503,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
};

export const config: Config = { path: '/api/health' };
