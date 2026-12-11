// First-party commission accounting.
//
//   Stripe confirms payment (webhook) ─► order paid ─► commission PENDING (+ledger entry)
//   holding period passes (hourly job) ─► APPROVED (available for payout)
//   payout created ─► SCHEDULED ─► transfer/payment recorded ─► PAID
//   full refund / lost dispute ─► REVERSED (negative ledger entry; deducted from the next payout if already paid)
//   partial refund ─► amount reduced proportionally (negative adjustment entry)
//
// Every amount is integer cents. The rate used is the snapshot captured at checkout, so later
// changes to a product's commission never alter existing commissions.
import { commissionAfterRefund, commissionForSale, formatMoney } from '../../shared/money';
import type { Deps } from '../deps';
import { nowOf } from '../deps';
import type { CheckoutRecord, Order } from '../repo/types';
import { notifyAffiliate, raiseAlert, resolveAlerts } from './notify';

const cta = { label: 'View my sales & earnings', path: '/dashboard/earnings' };

export interface SaleAttribution {
  affiliateId: string;
  clickId: string | null;
  commissionType: 'percentage' | 'fixed';
  commissionValue: number;
}

/** The amount the commission rate applies to: what was paid for the product, excluding tax. */
export function commissionBasis(order: Pick<Order, 'amount_cents' | 'tax_cents'>): number {
  return Math.max(order.amount_cents - (order.tax_cents ?? 0), 0);
}

/**
 * Decide whether a paid order earns a commission, from the server-side checkout snapshot.
 * Returns null (with a note recorded on the order) when it does not.
 */
export async function attributionForOrder(deps: Deps, checkout: CheckoutRecord | null, customerEmail: string | null): Promise<{ attribution: SaleAttribution | null; note: string | null }> {
  if (!checkout?.affiliate_id) return { attribution: null, note: null };
  const affiliate = await deps.repo.getAffiliateById(checkout.affiliate_id);
  if (!affiliate) return { attribution: null, note: 'affiliate_missing' };
  if (affiliate.status !== 'active') return { attribution: null, note: `affiliate_${affiliate.status}` };
  const profile = await deps.repo.getProfileById(affiliate.user_id);
  if (profile && customerEmail && profile.email.trim().toLowerCase() === customerEmail.trim().toLowerCase()) {
    return { attribution: null, note: 'self_referral' };
  }
  return {
    attribution: { affiliateId: affiliate.id, clickId: checkout.click_id, commissionType: checkout.commission_type, commissionValue: checkout.commission_value },
    note: null,
  };
}

/** Records the commission for a paid order exactly once (database-enforced) and notifies the affiliate. */
export async function recordSaleCommission(deps: Deps, order: Order, a: SaleAttribution, productName: string) {
  const basis = commissionBasis(order);
  const amount = commissionForSale(basis, a.commissionType, a.commissionValue);
  const { commission_id, created } = await deps.repo.recordCommission({
    order_id: order.id,
    affiliate_id: a.affiliateId,
    product_id: order.product_id,
    click_id: a.clickId,
    basis_cents: basis,
    commission_type: a.commissionType,
    commission_value: a.commissionValue,
    amount_cents: amount,
    currency: order.currency,
    hold_until: null,
  });
  if (created) {
    const settings = await deps.repo.getSettings();
    const money = formatMoney(amount, order.currency);
    await notifyAffiliate(deps, a.affiliateId, {
      kind: 'commission_earned',
      title: 'New sale — commission pending',
      body: `A customer bought ${productName} (${formatMoney(basis, order.currency)}) through your link. You earned ${money}, payable after the ${settings.commission_hold_days}-day holding period.`,
      productId: order.product_id,
      dedupeKey: `commission:${commission_id}:earned`,
      email: {
        subject: `You earned a ${money} commission`,
        paragraphs: [`Good news: a customer bought ${productName} through your link, and Stripe has confirmed the payment.`, `Your commission is ${money}. It stays pending for the ${settings.commission_hold_days}-day refund holding period, then becomes available for payout.`],
        cta,
      },
    }).catch((err) => deps.logger.warn('commission notification failed', { commission_id, err }));
  }
  return { commissionId: commission_id, created, amountCents: amount };
}

/**
 * Applies a refund to the order's commission. `refundedTotalCents` is the cumulative refunded amount
 * reported by Stripe, so replays and out-of-order deliveries converge on the same result.
 */
export async function adjustCommissionForRefund(deps: Deps, order: Order, refundedTotalCents: number, reason: string) {
  const commission = await deps.repo.getCommissionByOrder(order.id);
  if (!commission) return null;
  const target = commissionAfterRefund(commission.original_amount_cents, order.amount_cents, refundedTotalCents);
  const result = await deps.repo.adjustCommission(order.id, target, reason);
  if (result && result.delta_cents !== 0) await notifyAdjustment(deps, order, commission.affiliate_id, commission.id, result.new_status === 'reversed', -result.delta_cents, result.previous_status);
  return result;
}

/** Reverses the order's commission entirely (lost dispute, admin reversal). */
export async function reverseCommission(deps: Deps, order: Order, reason: string) {
  const commission = await deps.repo.getCommissionByOrder(order.id);
  if (!commission) return null;
  const result = await deps.repo.adjustCommission(order.id, 0, reason);
  if (result && result.delta_cents !== 0) await notifyAdjustment(deps, order, commission.affiliate_id, commission.id, true, -result.delta_cents, result.previous_status);
  return result;
}

async function notifyAdjustment(deps: Deps, order: Order, affiliateId: string, commissionId: string, reversed: boolean, amountCents: number, previousStatus: string) {
  const product = await deps.repo.getProductById(order.product_id);
  const what = product ? ` for ${product.name}` : '';
  const money = formatMoney(amountCents, order.currency);
  const afterPayout = previousStatus === 'paid' || previousStatus === 'scheduled';
  await notifyAffiliate(deps, affiliateId, reversed ? {
    kind: 'commission_reversed', title: 'Commission reversed',
    body: `The sale${what} was refunded or charged back, so ${money} was reversed.${afterPayout ? ' It will be deducted from your next payout.' : ''}`,
    productId: order.product_id, dedupeKey: `commission:${commissionId}:reversed`,
    email: { subject: `A ${money} commission was reversed`, paragraphs: [`The sale${what} behind your commission was refunded or charged back, so ${money} has been reversed.`, afterPayout ? 'Because this commission was already paid, the amount will be deducted from your next payout.' : 'Reversals do not affect your other commissions.'], cta },
  } : {
    kind: 'commission_adjusted', title: 'Commission adjusted',
    body: `The sale${what} was partially refunded, so your commission was reduced by ${money}.`,
    productId: order.product_id, dedupeKey: `commission:${commissionId}:adjusted:${amountCents}:${order.refunded_amount_cents}`,
  }).catch((err) => deps.logger.warn('commission adjustment notice failed', { err }));
}

/** Hourly job: approve commissions whose holding period has ended, then notify each affiliate once. */
export async function approveDueCommissions(deps: Deps) {
  const approved = await deps.repo.approveDueCommissions();
  for (const c of approved) {
    const product = await deps.repo.getProductById(c.product_id);
    await notifyAffiliate(deps, c.affiliate_id, {
      kind: 'commission_approved', title: 'Commission approved',
      body: `Your ${formatMoney(c.amount_cents, c.currency)} commission${product ? ` for ${product.name}` : ''} is approved and available for the next payout.`,
      productId: c.product_id, dedupeKey: `commission:${c.commission_id}:approved`,
    }).catch((err) => deps.logger.warn('approval notice failed', { err }));
  }
  return approved.length;
}

/** Hourly job: fill in Stripe processing fees that were not available when the payment was confirmed. */
export async function backfillStripeFees(deps: Deps, limit = 50) {
  let updated = 0;
  for (const order of await deps.repo.listOrdersMissingFees(limit)) {
    if (!order.stripe_payment_intent_id) continue;
    try {
      const d = await deps.stripe.getPaymentDetails(order.stripe_payment_intent_id);
      if (d.feeCents == null) continue;
      await deps.repo.updateOrder(order.id, { stripe_fee_cents: d.feeCents, net_amount_cents: d.netCents, stripe_charge_id: order.stripe_charge_id ?? d.chargeId });
      updated++;
    } catch (err) {
      deps.logger.warn('fee backfill failed', { orderId: order.id, err });
    }
  }
  return updated;
}

/** Runs the scheduled ledger maintenance (hourly). Failures raise an alert and never throw past here. */
export async function runLedgerJobs(deps: Deps) {
  const startedAt = nowOf(deps);
  try {
    const approved = await approveDueCommissions(deps);
    const fees = await backfillStripeFees(deps);
    // Payouts only ever include APPROVED balances (after the holding period / review).
    const { runAutomaticPayouts } = await import('./payouts');
    const payouts = (await runAutomaticPayouts(deps)).filter((r) => r.outcome === 'paid').length;
    await deps.repo.setSyncState('ledger_jobs', 'ok');
    await resolveAlerts(deps, ['jobs:ledger']);
    deps.logger.info('ledger jobs complete', { approved, fees, payouts, ms: Date.now() - startedAt.getTime() });
    return { approved, fees, payouts };
  } catch (err) {
    deps.logger.error('ledger jobs failed', { err });
    await deps.repo.setSyncState('ledger_jobs', 'error', (err as Error).message).catch(() => {});
    await raiseAlert(deps, {
      dedupe_key: 'jobs:ledger', severity: 'critical', category: 'scheduler',
      title: 'Commission approval job failed',
      message: `The hourly commission job failed: ${(err as Error).message}`,
      recommended_action: 'Check the ledger-scheduled function logs in Netlify. Commissions stay pending until the job succeeds; nothing is lost.',
    });
    throw err;
  }
}
