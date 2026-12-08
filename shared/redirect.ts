// Safe post-auth return destinations. Only same-origin, allow-listed app paths are accepted;
// anything else (absolute URLs, protocol-relative, backslashes, control chars) falls back.

const ALLOWED_PREFIXES = ['/dashboard', '/marketplace', '/order/'];

export function safeNextPath(input: string | null | undefined, fallback = '/dashboard'): string {
  if (!input || typeof input !== 'string') return fallback;
  let value: string;
  try {
    value = decodeURIComponent(input);
  } catch {
    return fallback;
  }
  if (value.length > 300) return fallback;
  if (!value.startsWith('/') || value.startsWith('//')) return fallback;
  if (/[\\\u0000-\u001f\u007f]/.test(value)) return fallback;
  if (/^\/+[a-z][a-z0-9+.-]*:/i.test(value)) return fallback;
  // Resolve against a dummy origin to normalise dot-segments, then re-check.
  let url: URL;
  try {
    url = new URL(value, 'https://app.invalid');
  } catch {
    return fallback;
  }
  if (url.origin !== 'https://app.invalid') return fallback;
  const path = url.pathname + url.search;
  if (!ALLOWED_PREFIXES.some((p) => path === p || path.startsWith(p.endsWith('/') ? p : `${p}/`) || path.startsWith(`${p}?`))) {
    return fallback;
  }
  return path;
}

/** Destination after onboarding when a visitor clicked "Sign Up to Promote" on a product. */
export function promotionCenterPath(productId: string): string {
  if (!/^[0-9a-f-]{36}$/i.test(productId)) return '/dashboard';
  return `/dashboard/product/${productId}`;
}
