import type { Config } from '@netlify/functions';
import { z } from 'zod';
import { badRequest } from '../../server/errors';
import { assertSameOrigin, handler, json, readJson, requireAdmin, requireUser } from '../../server/http';
import { runtime } from '../../server/runtime';
import { cancelPayout, markPayoutPaid, runPayouts } from '../../server/services/payouts';

const body = z.discriminatedUnion('action', [
  z.object({ action: z.literal('run'), affiliateId: z.string().uuid().optional() }),
  z.object({ action: z.literal('mark_paid'), payoutId: z.string().uuid(), reference: z.string().min(3).max(200) }),
  z.object({ action: z.literal('cancel'), payoutId: z.string().uuid(), reason: z.string().max(300).default('') }),
]);

// POST /api/admin/payouts { action: 'run' | 'mark_paid' | 'cancel', ... }
export default handler(['POST'], async (req) => {
  const { deps, env } = runtime();
  assertSameOrigin(req, env.APP_BASE_URL);
  const user = await requireUser(req, env.SUPABASE_URL, env.SUPABASE_ANON_KEY);
  await requireAdmin(deps.repo, user);
  const parsed = body.safeParse(await readJson(req));
  if (!parsed.success) throw badRequest('Invalid request.');
  const b = parsed.data;
  if (b.action === 'run') return json({ results: await runPayouts(deps, user.id, { affiliateId: b.affiliateId }) });
  if (b.action === 'mark_paid') return json(await markPayoutPaid(deps, user.id, b.payoutId, b.reference));
  return json(await cancelPayout(deps, user.id, b.payoutId, b.reason));
});

export const config: Config = { path: '/api/admin/payouts' };
