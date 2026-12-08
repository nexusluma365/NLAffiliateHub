import type { Config } from '@netlify/functions';
import { onboardRequestSchema } from '../../shared/schemas';
import { badRequest, tooManyRequests } from '../../server/errors';
import { assertSameOrigin, handler, json, readJson, requireUser } from '../../server/http';
import { runtime } from '../../server/runtime';
import { onboardAffiliate } from '../../server/services/affiliates';

export default handler(['POST'], async (req) => {
  const { deps, env } = runtime();
  assertSameOrigin(req, env.APP_BASE_URL);
  const user = await requireUser(req, env.SUPABASE_URL, env.SUPABASE_ANON_KEY);
  if (!(await deps.repo.rateLimit(`onboard:${user.id}`, 20, 600))) throw tooManyRequests();
  const parsed = onboardRequestSchema.safeParse(await readJson(req));
  if (!parsed.success) throw badRequest('Invalid request.');
  return json(await onboardAffiliate(deps, user, parsed.data.productId));
});

export const config: Config = { path: '/api/affiliate/onboard' };
