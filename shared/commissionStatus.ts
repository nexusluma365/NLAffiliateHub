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
