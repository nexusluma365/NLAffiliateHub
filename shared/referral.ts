// Rewardful tracks visitors who land on ANY page running rw.js with `?via=<affiliate token>`.
// A per-product promotional link is therefore the product's sales page + the affiliate's token.
// (Documented link format; see docs/INTEGRATIONS.md.)

const TOKEN_RE = /^[A-Za-z0-9-]{1,100}$/;

export function isValidRewardfulToken(token: string): boolean {
  return TOKEN_RE.test(token);
}

export function buildReferralUrl(salesPageUrl: string, token: string): string {
  if (!isValidRewardfulToken(token)) throw new Error('Invalid Rewardful link token');
  const url = new URL(salesPageUrl);
  if (url.protocol !== 'https:' && url.hostname !== 'localhost') {
    throw new Error('Sales page must use https');
  }
  url.searchParams.set('via', token);
  return url.toString();
}

/** Rewardful referral IDs are UUIDs; Stripe's client_reference_id must never be blank. */
export function sanitizeReferralId(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const v = input.trim();
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v) ? v : null;
}
