import type { Config } from '@netlify/functions';
import { tooManyRequests } from '../../server/errors';
import { assertSameOrigin, handler, json, requireUser } from '../../server/http';
import { runtime } from '../../server/runtime';
import { portalUrlForUser } from '../../server/services/affiliates';

// Returns a single-use Rewardful SSO link (expires ~1 minute). The browser must redirect immediately.
export default handler(['POST'], async (req) => {
  const { deps, env } = runtime();
  assertSameOrigin(req, env.APP_BASE_URL);
  const user = await requireUser(req, env.SUPABASE_URL, env.SUPABASE_ANON_KEY);
  if (!(await deps.repo.rateLimit(`portal:${user.id}`, 10, 600))) throw tooManyRequests();
  return json({ url: await portalUrlForUser(deps, user) });
});

export const config: Config = { path: '/api/affiliate/portal' };
