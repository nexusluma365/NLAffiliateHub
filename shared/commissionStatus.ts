// Maps Rewardful's documented commission/payout states onto the five states the UI shows.
// Rewardful commission states: pending | due | paid | voided
// Rewardful payout states:     pending | due | processing | paid

export type CommissionUiStatus = 'pending' | 'approved' | 'scheduled' | 'paid' | 'reversed';

export interface ProviderCommissionState {
  state: string;
  paid_at?: string | null;
  voided_at?: string | null;
  payout_state?: string | null;
}

export function mapCommissionStatus(c: ProviderCommissionState): CommissionUiStatus {
  const state = (c.state ?? '').toLowerCase();
  if (state === 'voided' || c.voided_at) return 'reversed';
  // "Paid" only when the provider itself reports the commission paid with a timestamp.
  if (state === 'paid' && c.paid_at) return 'paid';
  if (state === 'paid' && !c.paid_at) return 'scheduled';
  if (c.payout_state === 'processing') return 'scheduled';
  if (state === 'due') return 'approved';
  return 'pending';
}

export const COMMISSION_STATUS_LABELS: Record<CommissionUiStatus, string> = {
  pending: 'Commission earned — pending approval',
  approved: 'Approved — due for payout',
  scheduled: 'Scheduled — payout processing',
  paid: 'Paid — confirmed by payout provider',
  reversed: 'Reversed — refund, chargeback or void',
};
