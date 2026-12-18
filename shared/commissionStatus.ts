// Commission lifecycle (first-party ledger):
//   pending   – sale confirmed by Stripe; inside the refund/dispute holding period
//   approved  – holding period passed (and review, if required); available for the next payout
//   scheduled – included in a payout that is being processed
//   paid      – the payout was sent (Stripe transfer id or recorded payment reference)
//   reversed  – the sale was fully refunded or charged back

export type CommissionUiStatus = 'pending' | 'approved' | 'scheduled' | 'paid' | 'reversed';

export const COMMISSION_STATUS_LABELS: Record<CommissionUiStatus, string> = {
  pending: 'Pending — inside the refund holding period',
  approved: 'Approved — payable in the next payout run',
  scheduled: 'Transfer initiated — payout processing',
  paid: 'Transferred — sent to your payout account',
  reversed: 'Reversed — refund or chargeback',
};

// ---------------------------------------------------------------------------------------------
// Affiliate-facing statuses. The ledger keeps its five internal states; affiliates see exactly
// Pending, Approved, Paid, Refunded or Reversed, plus a separate payout status, so a commission is
// never shown as paid just because a checkout succeeded.

export type AffiliateCommissionStatus = 'pending' | 'approved' | 'paid' | 'refunded' | 'reversed';
export type AffiliatePayoutStatus = 'not_payable_yet' | 'awaiting_payout' | 'processing' | 'transferred' | 'not_payable';

export const AFFILIATE_STATUS_LABELS: Record<AffiliateCommissionStatus, string> = {
  pending: 'Pending',
  approved: 'Approved',
  paid: 'Paid',
  refunded: 'Refunded',
  reversed: 'Reversed',
};

export const PAYOUT_STATUS_LABELS: Record<AffiliatePayoutStatus, string> = {
  not_payable_yet: 'Not payable yet',
  awaiting_payout: 'Awaiting payout',
  processing: 'Payout processing',
  transferred: 'Transferred',
  not_payable: 'Not payable',
};

/** A reversal caused by a customer refund reads "Refunded"; chargebacks and other reversals read "Reversed". */
export function affiliateCommissionStatus(c: { status: CommissionUiStatus; reversal_reason: string | null }): AffiliateCommissionStatus {
  if (c.status === 'reversed') return /refund/i.test(c.reversal_reason ?? '') ? 'refunded' : 'reversed';
  if (c.status === 'scheduled') return 'approved';
  return c.status;
}

export function affiliatePayoutStatus(c: { status: CommissionUiStatus }): AffiliatePayoutStatus {
  switch (c.status) {
    case 'pending': return 'not_payable_yet';
    case 'approved': return 'awaiting_payout';
    case 'scheduled': return 'processing';
    case 'paid': return 'transferred';
    default: return 'not_payable';
  }
}

/** Short, stable order reference shown to affiliates and admins (first 8 characters of the order id). */
export function orderReference(orderId: string): string {
  return orderId.replace(/-/g, '').slice(0, 8).toUpperCase();
}
