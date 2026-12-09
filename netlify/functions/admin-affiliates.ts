import type { Config } from '@netlify/functions';
import { z } from 'zod';
import { badRequest } from '../../server/errors';
import { assertSameOrigin, handler, json, readJson, requireAdmin, requireUser } from '../../server/http';
import { runtime } from '../../server/runtime';
import { setAffiliateStatus } from '../../server/services/affiliates';

const body = z.object({ affiliateId: z.string().uuid(), action: z.enum(['approve', 'suspend', 'reject', 'reactivate']), reason: z.string().trim().max(500).optional() });

// POST /api/admin/affiliates  { affiliateId, action } -> approve/suspend/reject/reactivate an affiliate
export default handler(['POST'], async (req) => {
  const { deps, env } = runtime();
  assertSameOrigin(req, env.APP_BASE_URL);
  const user = await requireUser(req, env.SUPABASE_URL, env.SUPABASE_ANON_KEY);
  await requireAdmin(deps.repo, user);
  const parsed = body.safeParse(await readJson(req));
  if (!parsed.success) throw badRequest('Invalid request.');
  return json(await setAffiliateStatus(deps, user.id, parsed.data.affiliateId, parsed.data.action, parsed.data.reason));
});

export const config: Config = { path: '/api/admin/affiliates' };
