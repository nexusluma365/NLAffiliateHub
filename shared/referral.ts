// First-party affiliate tracking links: https://<site>/go/<product-slug>?ref=<NL-AF-000123>
// The public affiliate ID only identifies who referred the visitor. It is not a credential and
// grants no access; prices and commission rates are always read from the database at checkout.

export const PUBLIC_ID_RE = /^NL-AF-\d{6,}$/;
const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Normalises a ?ref= value (case-insensitive) to the canonical public ID, or null if invalid. */
export function parsePublicId(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const v = input.trim().toUpperCase();
  return PUBLIC_ID_RE.test(v) ? v : null;
}

export function buildTrackingLink(appBaseUrl: string, productSlug: string, publicId: string): string {
  if (!SLUG_RE.test(productSlug)) throw new Error('Invalid product slug');
  const id = parsePublicId(publicId);
  if (!id) throw new Error('Invalid affiliate ID');
  const url = new URL(`/go/${productSlug}`, appBaseUrl);
  url.searchParams.set('ref', id);
  return url.toString();
}

/** Default hosted sales page for a product. */
export function defaultSalesPageUrl(appBaseUrl: string, productSlug: string): string {
  return new URL(`/offer/${productSlug}`, appBaseUrl).toString();
}

/** Click ids are UUIDs (carried as ?nlc= on the sales page for cookie-less attribution). */
export function sanitizeClickId(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const v = input.trim();
  return UUID_RE.test(v) ? v.toLowerCase() : null;
}

/** First-party visitor cookie value: random, URL-safe, no personal data. */
export const VISITOR_ID_RE = /^[A-Za-z0-9_-]{16,64}$/;
export const VISITOR_COOKIE = 'nl_vid';

/** Reads the visitor id from a Cookie header. */
export function readVisitorCookie(cookieHeader: string | null | undefined): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k === VISITOR_COOKIE) {
      const v = decodeURIComponent(rest.join('='));
      return VISITOR_ID_RE.test(v) ? v : null;
    }
  }
  return null;
}
