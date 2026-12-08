import { promotionCenterPath, safeNextPath } from './redirect';

/**
 * Supabase Auth with email confirmation enabled returns a user with an EMPTY identities
 * array (and no error) when the email is already registered — it does not reveal this via
 * an error to prevent enumeration. We use it to steer the visitor to log in instead.
 */
export function isExistingAccountSignup(result: { user: { identities?: unknown[] | null } | null } | null): boolean {
  const identities = result?.user?.identities;
  return Array.isArray(identities) && identities.length === 0;
}

/** Where to land after verification/login, preserving the product the visitor chose. */
export function postAuthDestination(params: { next?: string | null; productId?: string | null }): string {
  if (params.productId) return promotionCenterPath(params.productId);
  return safeNextPath(params.next ?? null, '/dashboard');
}

/** Email-verification redirect that carries the selected product through confirmation. */
export function verificationRedirectUrl(appOrigin: string, productId?: string | null): string {
  const url = new URL('/affiliate/login', appOrigin);
  url.searchParams.set('verified', '1');
  if (productId && /^[0-9a-f-]{36}$/i.test(productId)) url.searchParams.set('product', productId);
  return url.toString();
}
