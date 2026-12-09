import type { Config } from '@netlify/functions';
import { tooManyRequests } from '../../server/errors';
import { assertSameOrigin, handler, json, readJson, requireUser } from '../../server/http';
import { runtime } from '../../server/runtime';
import { connectDashboardLink, refreshConnectStatus, savePayoutSettings } from '../../server/services/payouts';

// POST /api/affiliate/payouts/settings  { method: 'manual', payoutEmail } | { method: 'stripe_connect' } -> { url? }
// POST /api/affiliate/payouts/status    -> refresh Stripe Connect onboarding status
// POST /api/affiliate/payouts/dashboard -> one-time link to the affiliate's Stripe Express dashboard
export default handler(['POST'], async (req) => {
  const { deps, env } = runtime();
  assertSameOrigin(req, env.APP_BASE_URL);
  const user = await requireUser(req, env.SUPABASE_URL, env.SUPABASE_ANON_KEY);
  if (!(await deps.repo.rateLimit(`payout-settings:${user.id}`, 20, 600))) throw tooManyRequests();
  const path = new URL(req.url).pathname;
  if (path.endsWith('/status')) return json(await refreshConnectStatus(deps, user));
  if (path.endsWith('/dashboard')) return json({ url: await connectDashboardLink(deps, user) });
  return json(await savePayoutSettings(deps, user, await readJson(req)));
});

export const config: Config = { path: ['/api/affiliate/payouts/settings', '/api/affiliate/payouts/status', '/api/affiliate/payouts/dashboard'] };
