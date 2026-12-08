// Rewardful is the system of record for referrals and commissions. This module keeps a
// clearly-labelled local cache (commission_snapshots, with last_synced_at) and confirms
// local referral attributions when Rewardful reports which affiliate a referral belongs to.
import { mapCommissionStatus, type CommissionUiStatus } from '../../shared/commissionStatus';
import { formatMoney } from '../../shared/money';
import type { RewardfulCommission, RewardfulPayout } from '../clients/rewardful';
import type { Deps } from '../deps';
import { nowOf } from '../deps';
import { notifyAffiliate, raiseAlert, resolveAlerts } from './notify';

interface ReferralLike {
  id: string;
  affiliate?: { id: string } | null;
}

/** Link a Rewardful referral (UUID == Stripe client_reference_id) to our order + affiliate. */
export async function confirmAttribution(deps: Deps, referral: ReferralLike): Promise<'confirmed' | 'no_order' | 'no_affiliate'> {
  const orders = await deps.repo.getOrdersByReferral(referral.id);
  if (!orders.length) return 'no_order';
  const affiliate = referral.affiliate?.id ? await deps.repo.getAffiliateByRewardfulId(referral.affiliate.id) : null;
  for (const order of orders) {
    const existing = await deps.repo.getAttributionByOrder(order.id);
    const reversed = order.payment_status === 'refunded' || existing?.attribution_status === 'reversed';
    // One Rewardful referral can lead to purchases of multiple products.
    await deps.repo.upsertAttribution({
      order_id: order.id,
      affiliate_id: affiliate?.id ?? null,
      product_id: order.product_id,
      provider_referral_id: referral.id,
      attribution_status: reversed ? 'reversed' : affiliate ? 'confirmed' : 'unmatched',
      sale_amount_cents: existing?.sale_amount_cents ?? order.amount_cents,
      currency: existing?.currency ?? order.currency,
      attribution_source: 'rewardful',
      confirmed_at: affiliate ? (existing?.confirmed_at ?? nowOf(deps).toISOString()) : null,
    });
  }
  return affiliate ? 'confirmed' : 'no_affiliate';
}

export async function upsertCommission(deps: Deps, c: RewardfulCommission, payout?: Pick<RewardfulPayout, 'id' | 'state'>): Promise<void> {
  const sale = c.sale ?? null;
  const providerAffiliateId = (sale?.affiliate as { id?: string } | undefined)?.id ?? null;
  const affiliate = providerAffiliateId ? await deps.repo.getAffiliateByRewardfulId(providerAffiliateId) : null;
  const referralId = (sale?.referral as { id?: string } | undefined)?.id ?? null;
  const stripeCustomerId = sale?.referral?.stripe_customer_id ?? null;
  const referredOrders = referralId ? await deps.repo.getOrdersByReferral(referralId) : [];
  const order = stripeCustomerId
    ? await deps.repo.getOrderByStripeCustomerId(stripeCustomerId)
    : referredOrders.length === 1 ? referredOrders[0] : null;

  if (referralId) await confirmAttribution(deps, { id: referralId, affiliate: providerAffiliateId ? { id: providerAffiliateId } : null });

  // Payout payloads may omit the nested sale: keep previously reconciled links in that case.
  const prev = await deps.repo.getCommissionSnapshot(c.id);
  const status = mapCommissionStatus({ state: c.state, paid_at: c.paid_at, voided_at: c.voided_at, payout_state: payout?.state ?? null });
  const affiliateId = affiliate?.id ?? prev?.affiliate_id ?? null;
  const productId = order?.product_id ?? prev?.product_id ?? null;
  await deps.repo.upsertCommissionSnapshot({
    provider_commission_id: c.id,
    affiliate_id: affiliate?.id ?? prev?.affiliate_id ?? null,
    order_id: order?.id ?? prev?.order_id ?? null,
    product_id: order?.product_id ?? prev?.product_id ?? null,
    provider_affiliate_id: providerAffiliateId ?? prev?.provider_affiliate_id ?? null,
    provider_sale_id: sale?.id ?? prev?.provider_sale_id ?? null,
    provider_payout_id: payout?.id ?? prev?.provider_payout_id ?? null,
    provider_state: c.state,
    amount_cents: c.amount,
    currency: (c.currency ?? 'usd').toLowerCase(),
    status,
    due_at: c.due_at ?? null,
    // Only persist paid_at when the provider reports the commission as paid.
    paid_at: c.state === 'paid' ? (c.paid_at ?? null) : null,
    voided_at: c.voided_at ?? null,
    last_synced_at: nowOf(deps).toISOString(),
    provider_created_at: c.created_at ?? prev?.provider_created_at ?? null,
  });

  if (affiliateId) {
    await notifyCommissionChange(deps, { id: c.id, amount: c.amount, currency: (c.currency ?? 'usd').toLowerCase(), created_at: c.created_at }, affiliateId, productId, prev, status)
      .catch((err) => deps.logger.warn('commission notification failed', { commissionId: c.id, err }));
  }
}

const RECENT_MS = 7 * 86_400_000;

/**
 * Notify the affiliate about a commission's status change exactly once per status (dedupe keys).
 * Historic commissions seen for the first time by a sync (older than 7 days) are not announced.
 */
async function notifyCommissionChange(
  deps: Deps,
  c: { id: string; amount: number; currency: string; created_at?: string },
  affiliateId: string,
  productId: string | null,
  prev: { status: CommissionUiStatus; affiliate_id: string | null } | null,
  status: CommissionUiStatus,
) {
  const recent = !c.created_at || nowOf(deps).getTime() - new Date(c.created_at).getTime() < RECENT_MS;
  const knownBefore = Boolean(prev?.affiliate_id);
  const product = productId ? await deps.repo.getProductById(productId) : null;
  const what = product ? ` for ${product.name}` : '';
  const amount = formatMoney(c.amount, c.currency);
  const cta = { label: 'View my commissions', path: '/dashboard/commissions' };

  if (!knownBefore && recent && status !== 'reversed') {
    await notifyAffiliate(deps, affiliateId, {
      kind: 'commission_earned',
      title: 'Commission earned — pending approval',
      body: `You earned ${amount}${what}. It becomes payable after the refund window closes.`,
      productId, dedupeKey: `commission:${c.id}:earned`,
      email: { subject: `You earned a ${amount} commission`, paragraphs: [`Good news: a sale${what} through your link was confirmed and you earned ${amount}.`, 'The commission is pending until the refund window closes, then it is approved for the next payout.'], cta },
    });
  }
  if (!knownBefore && !recent) return;
  if (status === prev?.status) return;
  if (status === 'approved' && prev) {
    await notifyAffiliate(deps, affiliateId, {
      kind: 'commission_approved', title: 'Commission approved', body: `Your ${amount} commission${what} is approved and due for the next payout.`,
      productId, dedupeKey: `commission:${c.id}:approved`,
    });
  }
  if (status === 'reversed' && prev) {
    await notifyAffiliate(deps, affiliateId, {
      kind: 'commission_reversed', title: 'Commission reversed', body: `Your ${amount} commission${what} was reversed because the sale was refunded, disputed or voided.`,
      productId, dedupeKey: `commission:${c.id}:reversed`,
      email: { subject: `A ${amount} commission was reversed`, paragraphs: [`The sale${what} behind your ${amount} commission was refunded, disputed or voided, so the commission has been reversed.`, 'Reversals are part of the program terms and do not affect your other commissions.'], cta },
    });
  }
  if (status === 'paid') {
    await notifyAffiliate(deps, affiliateId, {
      kind: 'commission_paid', title: 'Commission paid', body: `Your ${amount} commission${what} was paid by the payout provider.`,
      productId, dedupeKey: `commission:${c.id}:paid`,
      email: { subject: `Payout confirmed: ${amount}`, paragraphs: [`Your ${amount} commission${what} has been paid to your payout account.`, 'Payouts are sent through PayPal or Wise according to the details in your affiliate portal.'], cta },
    });
  }
}

/** Full reconciliation run (scheduled hourly). Bounded pagination respects Rewardful rate limits. */
export async function syncAllCommissions(deps: Deps): Promise<{ commissions: number; payouts: number }> {
  let commissions = 0;
  let payouts = 0;
  try {
    for await (const c of deps.rewardful.paginate((page) => deps.rewardful.listCommissions({ page }))) {
      await upsertCommission(deps, c as RewardfulCommission);
      commissions++;
    }
    // Payouts in "processing" mark their commissions as scheduled; "paid" payouts are reflected
    // through the commissions' own paid state (never inferred locally).
    for await (const p of deps.rewardful.paginate((page) => deps.rewardful.listPayouts({ page, state: 'processing' }))) {
      const payout = p as RewardfulPayout;
      for (const c of payout.commissions ?? []) await upsertCommission(deps, c, payout);
      payouts++;
    }
    await deps.repo.setSyncState('rewardful_commissions', 'ok');
    await resolveAlerts(deps, ['sync:rewardful_commissions']);
  } catch (err) {
    deps.logger.error('rewardful commission sync failed', { err });
    await deps.repo.setSyncState('rewardful_commissions', 'error', (err as Error).message);
    await raiseAlert(deps, {
      dedupe_key: 'sync:rewardful_commissions',
      severity: 'critical',
      category: 'reconciliation',
      title: 'Commission reconciliation failed',
      message: `The scheduled Rewardful sync failed: ${(err as Error).message}`,
      recommended_action: 'Check REWARDFUL_API_SECRET and Rewardful status. Webhooks still update commissions; the next successful sync resolves this alert.',
    });
    throw err;
  }
  return { commissions, payouts };
}

export async function syncAffiliateCommissions(deps: Deps, rewardfulAffiliateId: string): Promise<number> {
  let n = 0;
  for await (const c of deps.rewardful.paginate((page) => deps.rewardful.listCommissions({ affiliate_id: rewardfulAffiliateId, page }), 10)) {
    await upsertCommission(deps, c as RewardfulCommission);
    n++;
  }
  return n;
}
