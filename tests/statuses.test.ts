import { describe, expect, it } from 'vitest';
import { affiliateCommissionStatus, affiliatePayoutStatus, orderReference, type CommissionUiStatus } from '../shared/commissionStatus';

const c = (status: CommissionUiStatus, reversal_reason: string | null = null) => ({ status, reversal_reason });

describe('affiliate-facing commission statuses', () => {
  it('maps the ledger states to Pending / Approved / Paid', () => {
    expect(affiliateCommissionStatus(c('pending'))).toBe('pending');
    expect(affiliateCommissionStatus(c('approved'))).toBe('approved');
    expect(affiliateCommissionStatus(c('scheduled'))).toBe('approved');
    expect(affiliateCommissionStatus(c('paid'))).toBe('paid');
  });

  it('shows refund reversals as Refunded and chargebacks as Reversed', () => {
    expect(affiliateCommissionStatus(c('reversed', 'Order refunded'))).toBe('refunded');
    expect(affiliateCommissionStatus(c('reversed', 'Order partially refunded'))).toBe('refunded');
    expect(affiliateCommissionStatus(c('reversed', 'Chargeback (dispute lost)'))).toBe('reversed');
    expect(affiliateCommissionStatus(c('reversed', null))).toBe('reversed');
  });

  it('never reports a commission as paid out before the payout is sent', () => {
    expect(affiliatePayoutStatus(c('pending'))).toBe('not_payable_yet');
    expect(affiliatePayoutStatus(c('approved'))).toBe('awaiting_payout');
    expect(affiliatePayoutStatus(c('scheduled'))).toBe('processing');
    expect(affiliatePayoutStatus(c('paid'))).toBe('transferred');
    expect(affiliatePayoutStatus(c('reversed', 'Order refunded'))).toBe('not_payable');
    for (const s of ['pending', 'approved', 'scheduled', 'reversed'] as CommissionUiStatus[]) {
      expect(affiliateCommissionStatus(c(s, 'Order refunded'))).not.toBe('paid');
    }
  });
});

describe('orderReference', () => {
  it('is a stable 8-character uppercase reference', () => {
    expect(orderReference('3f2a9c1e-7b44-4d2e-9a10-55c0d1e2f3a4')).toBe('3F2A9C1E');
    expect(orderReference('3f2a9c1e-7b44-4d2e-9a10-55c0d1e2f3a4')).toBe(orderReference('3F2A9C1E-7b44-4d2e-9a10-55c0d1e2f3a4'));
  });
});
