import type { Config } from '@netlify/functions';
import { assertSameOrigin, handler, json, requireAdmin, requireUser } from '../../server/http';
import { runtime } from '../../server/runtime';
import { syncAllCommissions } from '../../server/services/commissions';

// GET  /api/admin/rewardful/campaigns -> campaigns for product mapping
// POST /api/admin/rewardful/sync      -> manual commission/payout reconciliation
export default handler(['GET', 'POST'], async (req) => {
  const { deps, env } = runtime();
  const user = await requireUser(req, env.SUPABASE_URL, env.SUPABASE_ANON_KEY);
  await requireAdmin(deps.repo, user);
  if (req.method === 'GET') {
    const campaigns = await deps.rewardful.listCampaigns();
    return json({
      campaigns: campaigns.map((c) => ({
        id: c.id,
        name: c.name,
        url: c.url,
        reward_type: c.reward_type,
        commission_percent: c.commission_percent ?? null,
        commission_amount_cents: c.commission_amount_cents ?? null,
        commission_amount_currency: c.commission_amount_currency ?? null,
        days_until_commissions_are_due: c.days_until_commissions_are_due ?? null,
      })),
    });
  }
  assertSameOrigin(req, env.APP_BASE_URL);
  const result = await syncAllCommissions(deps);
  await deps.repo.audit(user.id, 'rewardful.manual_sync', 'commission_snapshots', null, result);
  return json(result);
});

export const config: Config = { path: ['/api/admin/rewardful/campaigns', '/api/admin/rewardful/sync'] };
