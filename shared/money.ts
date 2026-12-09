// All amounts are integer minor units (cents). Percentages are basis points (1% = 100).

export type CommissionType = 'percentage' | 'fixed';

export function assertCents(value: number, label = 'amount'): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`${label} must be a non-negative integer number of minor units`);
  }
}

/** Estimated gross commission for one qualifying sale, rounded down to the cent. */
export function estimateCommissionCents(
  priceCents: number,
  type: CommissionType,
  value: number,
): number {
  assertCents(priceCents, 'price');
  assertCents(value, 'commission value');
  if (type === 'fixed') return Math.min(value, priceCents);
  // integer arithmetic: price * bps / 10000
  return Math.floor((priceCents * value) / 10_000);
}

/**
 * Commission for a confirmed sale. The basis is what the customer paid for the product,
 * excluding tax (and after any discount). Fixed commissions never exceed the basis.
 */
export function commissionForSale(basisCents: number, type: CommissionType, value: number): number {
  return estimateCommissionCents(basisCents, type, value);
}

/**
 * Commission remaining after a (partial) refund, proportional to the share of the payment kept.
 * Integer arithmetic; rounds down so the affiliate is never overpaid.
 */
export function commissionAfterRefund(originalCommissionCents: number, totalPaidCents: number, refundedCents: number): number {
  assertCents(originalCommissionCents, 'commission');
  if (totalPaidCents <= 0 || refundedCents >= totalPaidCents) return 0;
  if (refundedCents <= 0) return originalCommissionCents;
  return Math.floor((originalCommissionCents * (totalPaidCents - refundedCents)) / totalPaidCents);
}

export function formatMoney(cents: number, currency = 'usd'): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: currency.toUpperCase() }).format(
    cents / 100,
  );
}

export function formatCommission(type: CommissionType, value: number, currency = 'usd'): string {
  if (type === 'fixed') return `${formatMoney(value, currency)} per sale`;
  const pct = value / 100;
  return `${Number.isInteger(pct) ? pct.toFixed(0) : pct.toFixed(2)}%`;
}

/** Parse a user-entered "49.99" into 4999 without floating point drift. */
export function parseMoneyToCents(input: string): number | null {
  const m = /^\s*(\d{1,7})(?:\.(\d{1,2}))?\s*$/.exec(input);
  if (!m) return null;
  const whole = Number(m[1]);
  const frac = Number((m[2] ?? '').padEnd(2, '0'));
  return whole * 100 + frac;
}

/** Parse "12.5" percent into basis points (1250). */
export function parsePercentToBps(input: string): number | null {
  const m = /^\s*(\d{1,3})(?:\.(\d{1,2}))?\s*$/.exec(input);
  if (!m) return null;
  const bps = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
  return bps <= 10_000 ? bps : null;
}
