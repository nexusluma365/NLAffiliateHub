import type { Config } from '@netlify/functions';
import { AppError, tooManyRequests } from '../../server/errors';
import { assertSameOrigin, handler, json, requireUser } from '../../server/http';
import { runtime } from '../../server/runtime';
import { requireActiveAffiliate } from '../../server/services/affiliates';
import { syncAffiliateCommissions } from '../../server/services/commissions';

// Refreshes this affiliate's commission cache from Rewardful and returns live link statistics.
export default handler(['POST'], async (req) => {
  const { deps, env } = runtime();
  assertSameOrigin(req, env.APP_BASE_URL);
  const user = await requireUser(req, env.SUPABASE_URL, env.SUPABASE_ANON_KEY);
  const { affiliate } = await requireActiveAffiliate(deps, user);
  if (!affiliate.rewardful_affiliate_id) throw new AppError(409, 'not_provisioned', 'Your tracking identity is not ready yet.');
  if (!(await deps.repo.rateLimit(`affsync:${affiliate.id}`, 2, 60))) throw tooManyRequests();
  const synced = await syncAffiliateCommissions(deps, affiliate.rewardful_affiliate_id);
  const rw = await deps.rewardful.getAffiliate(affiliate.rewardful_affiliate_id);
  const links = (rw.links ?? []).map((l) => ({ token: l.token, visitors: l.visitors ?? null, leads: l.leads ?? null, conversions: l.conversions ?? null }));
  return json({ synced, syncedAt: new Date().toISOString(), source: 'rewardful', links });
});

export const config: Config = { path: '/api/affiliate/sync' };
