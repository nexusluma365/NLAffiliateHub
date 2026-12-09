import type { Config } from '@netlify/functions';
import { z } from 'zod';
import { formatMoney } from '../../shared/money';
import { AppError, badRequest, notFound } from '../../server/errors';
import { assertSameOrigin, handler, json, readJson, requireAdmin, requireUser } from '../../server/http';
import { runtime } from '../../server/runtime';
import { reverseCommission } from '../../server/services/commissions';
import { notifyAffiliate } from '../../server/services/notify';

const body = z.object({
  action: z.enum(['approve', 'reverse']),
  commissionId: z.string().uuid(),
  reason: z.string().trim().max(300).optional(),
});

// POST /api/admin/commissions { action: 'approve' | 'reverse', commissionId, reason? }
export default handler(['POST'], async (req) => {
  const { deps, env } = runtime();
  assertSameOrigin(req, env.APP_BASE_URL);
  const user = await requireUser(req, env.SUPABASE_URL, env.SUPABASE_ANON_KEY);
  await requireAdmin(deps.repo, user);
  const parsed = body.safeParse(await readJson(req));
  if (!parsed.success) throw badRequest('Invalid request.');
  const { action, commissionId, reason } = parsed.data;
  const commission = await deps.repo.getCommission(commissionId);
  if (!commission) throw notFound('Commission not found.');

  if (action === 'approve') {
    if (!(await deps.repo.approveCommission(commissionId))) throw new AppError(409, 'not_approvable', 'Only pending commissions on paid orders can be approved.');
    await deps.repo.audit(user.id, 'commission.approved', 'commissions', commissionId);
    await notifyAffiliate(deps, commission.affiliate_id, {
      kind: 'commission_approved', title: 'Commission approved',
      body: `Your ${formatMoney(commission.amount_cents, commission.currency)} commission is approved and available for the next payout.`,
      productId: commission.product_id, dedupeKey: `commission:${commissionId}:approved`,
    }).catch(() => {});
    return json({ ok: true });
  }

  if (!reason || reason.length < 3) throw badRequest('Give a reason for the reversal.');
  const order = await deps.repo.getOrder(commission.order_id);
  if (!order) throw notFound('Order not found.');
  const result = await reverseCommission(deps, order, `Admin: ${reason}`);
  await deps.repo.audit(user.id, 'commission.reversed', 'commissions', commissionId, { reason });
  return json({ ok: true, result });
});

export const config: Config = { path: '/api/admin/commissions' };
