import type { Config } from '@netlify/functions';
import { handler, json, requireAdmin, requireUser } from '../../server/http';
import { runtime } from '../../server/runtime';

// GET /api/admin/finance -> the Stripe account's available and pending balance.
// (Sales, fees, refunds, commissions and net revenue come from the admin_metrics() database function.)
export default handler(['GET'], async (req, { log }) => {
  const { deps, env } = runtime();
  const user = await requireUser(req, env.SUPABASE_URL, env.SUPABASE_ANON_KEY);
  await requireAdmin(deps.repo, user);
  try {
    const balance = await deps.stripe.getBalance();
    return json({ stripe: { ...balance, mode: env.STRIPE_SECRET_KEY.includes('_live_') ? 'live' : 'test' } });
  } catch (err) {
    log.warn('stripe balance unavailable', { err });
    return json({ stripe: null, error: 'Stripe balance is temporarily unavailable.' });
  }
});

export const config: Config = { path: '/api/admin/finance' };
