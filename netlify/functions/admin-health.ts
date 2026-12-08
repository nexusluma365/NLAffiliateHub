import type { Config } from '@netlify/functions';
import { assertSameOrigin, handler, json, requireAdmin, requireUser } from '../../server/http';
import { runtime } from '../../server/runtime';
import { runHealthCheck } from '../../server/services/health';

// POST /api/admin/health -> run the health check now (alerts are read directly from system_alerts via RLS)
export default handler(['POST'], async (req) => {
  const { deps, env } = runtime();
  assertSameOrigin(req, env.APP_BASE_URL);
  const user = await requireUser(req, env.SUPABASE_URL, env.SUPABASE_ANON_KEY);
  await requireAdmin(deps.repo, user);
  const result = await runHealthCheck(deps);
  await deps.repo.audit(user.id, 'health.manual_check', 'system_alerts', null, result);
  return json(result);
});

export const config: Config = { path: '/api/admin/health' };
