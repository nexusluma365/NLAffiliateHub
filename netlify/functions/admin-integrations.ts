import type { Config } from '@netlify/functions';
import { z } from 'zod';
import { badRequest } from '../../server/errors';
import { assertSameOrigin, handler, json, readJson, requireAdmin, requireUser } from '../../server/http';
import { createServiceClient, SupabaseRepo } from '../../server/repo/supabase';
import { configurationStatus, testIntegration, type ProviderId } from '../../server/services/integrations';

const body = z.object({ provider: z.enum(['supabase', 'stripe', 'rewardful', 'r2', 'resend', 'netlify']) });

// GET  /api/admin/integrations -> configuration status per provider (variable NAMES only, never values)
// POST /api/admin/integrations { provider } -> run a read-only connection test and record the result
// Deliberately independent of runtime(): it must work while other providers are still unconfigured.
export default handler(['GET', 'POST'], async (req) => {
  const env = process.env;
  if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY || !env.SUPABASE_SERVICE_ROLE_KEY) {
    return json({ error: 'Supabase must be configured first (SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY) so administrators can sign in.', code: 'supabase_missing' }, 503);
  }
  const db = createServiceClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY);
  const repo = new SupabaseRepo(db);
  const user = await requireUser(req, env.SUPABASE_URL, env.SUPABASE_ANON_KEY);
  await requireAdmin(repo, user);

  if (req.method === 'GET') {
    const { data } = await db.from('sync_state').select('key, last_synced_at, last_status, last_error')
      .or('key.like.integration:%,key.eq.rewardful_commissions,key.eq.health_check');
    const states = new Map((data ?? []).map((r) => [r.key as string, r]));
    return json({
      providers: configurationStatus(env).map((s) => ({ ...s, lastCheck: states.get(`integration:${s.id}`) ?? null })),
      jobs: { rewardfulSync: states.get('rewardful_commissions') ?? null, healthCheck: states.get('health_check') ?? null },
    });
  }

  assertSameOrigin(req, env.APP_BASE_URL || new URL(req.url).origin);
  const parsed = body.safeParse(await readJson(req));
  if (!parsed.success) throw badRequest('Unknown provider.');
  const id = parsed.data.provider as ProviderId;
  const result = await testIntegration(id, env);
  await repo.setSyncState(`integration:${id}`, result.ok ? 'ok' : 'error', result.ok ? undefined : result.detail);
  await repo.audit(user.id, 'integration.tested', 'integrations', id, { ok: result.ok });
  return json(result);
});

export const config: Config = { path: '/api/admin/integrations' };
