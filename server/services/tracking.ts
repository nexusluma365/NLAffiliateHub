// First-party referral tracking for /go/<product-slug>?ref=<NL-AF-000123>.
//
// Attribution model (documented in docs/AFFILIATE_SYSTEM.md):
//   - Last eligible click wins, per product, within the attribution window (program_settings,
//     default 30 days). A click is eligible when, at click time, the affiliate is active and is
//     promoting that product.
//   - The visitor is identified by a random first-party cookie (nl_vid, HttpOnly, SameSite=Lax).
//     The click id is also forwarded to the sales page (?nlc=) as a fallback for browsers that
//     drop the cookie. Both are resolved and validated on the server at checkout.
//   - Bots, link-preview crawlers and prefetches are redirected but never recorded.
//   - The redirect ALWAYS happens, even if recording fails, so customers are never blocked.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { defaultSalesPageUrl, parsePublicId, readVisitorCookie, sanitizeClickId, VISITOR_COOKIE } from '../../shared/referral';
import { isApprovedUrl } from '../../shared/urls';
import type { Deps } from '../deps';
import { baseUrl } from '../deps';
import type { ClickInput } from '../repo/types';
import { approvedHosts } from './domains';

// Click ids travel to external sales pages as ?nlc=<uuid>.<signature>. The HMAC signature (keyed with the
// server's tracking secret) proves the id was issued by /go, so it cannot be guessed or forged; the server
// still validates every click against the database (exists, eligible, same product, inside the window).
function clickSignature(clickId: string, secret: string): string {
  return createHmac('sha256', `nlc:${secret}`).update(clickId).digest('base64url').slice(0, 22);
}

export function signClickId(clickId: string, secret: string): string {
  return `${clickId}.${clickSignature(clickId, secret)}`;
}

/** Returns the click id from a signed ?nlc= value, or null if the format or signature is invalid. */
export function verifyClickParam(input: unknown, secret: string): string | null {
  if (typeof input !== 'string' || input.length > 120) return null;
  const [id, sig] = input.trim().split('.');
  const clickId = sanitizeClickId(id);
  if (!clickId || !sig) return null;
  const expected = Buffer.from(clickSignature(clickId, secret));
  const given = Buffer.from(sig);
  return expected.length === given.length && timingSafeEqual(expected, given) ? clickId : null;
}

const BOT_RE = /bot|crawl|spider|slurp|preview|facebookexternalhit|facebot|embedly|quora link|outbrain|pinterest|vkshare|whatsapp|telegram|discord|skype|slack|bitlybot|headless|phantom|python-requests|curl\/|wget|go-http|java\/|okhttp|axios|node-fetch|lighthouse|pagespeed|monitor|uptime/i;
const FORWARDED_PARAMS = /^(utm_(source|medium|campaign|term|content)|gclid|fbclid|msclkid|ttclid)$/;
const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const COOKIE_MAX_AGE = 400 * 86_400; // browsers cap cookies at 400 days; the attribution window is enforced server-side

export interface GoRequest {
  method: string;
  url: string;
  headers: Headers;
  clientIp: string | null;
}

export interface GoResponse {
  location: string;
  setCookie: string | null;
  recorded: boolean;
}

export function isBot(method: string, headers: Headers): boolean {
  if (method === 'HEAD') return true;
  const ua = headers.get('user-agent') ?? '';
  if (!ua || ua.length < 10 || BOT_RE.test(ua)) return true;
  const purpose = `${headers.get('purpose') ?? ''} ${headers.get('sec-purpose') ?? ''} ${headers.get('x-moz') ?? ''}`.toLowerCase();
  return purpose.includes('prefetch') || purpose.includes('prerender');
}

export function deviceOf(ua: string): ClickInput['device'] {
  if (!ua) return 'unknown';
  if (/ipad|tablet|kindle|silk|playbook/i.test(ua)) return 'tablet';
  if (/mobi|iphone|ipod|android|blackberry|opera mini|iemobile/i.test(ua)) return 'mobile';
  return 'desktop';
}

export function hashIp(ip: string | null, secret: string): string | null {
  if (!ip) return null;
  return createHmac('sha256', secret).update(ip).digest('hex').slice(0, 40);
}

export function newVisitorId(): string {
  return randomBytes(18).toString('base64url');
}

function visitorCookie(value: string, secure: boolean): string {
  return `${VISITOR_COOKIE}=${value}; Max-Age=${COOKIE_MAX_AGE}; Path=/; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
}

function forwardedParams(url: URL): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of url.searchParams) {
    if (FORWARDED_PARAMS.test(k) && Object.keys(out).length < 8) out[k] = v.slice(0, 150);
  }
  return out;
}

function referrerHost(headers: Headers, ownHost: string): string | null {
  const ref = headers.get('referer');
  if (!ref) return null;
  try {
    const host = new URL(ref).hostname.toLowerCase();
    return host && host !== ownHost ? host.slice(0, 200) : null;
  } catch {
    return null;
  }
}

function destination(deps: Deps, hosts: string[], salesPageUrl: string | null, slug: string, params: Record<string, string>, clickId: string | null): string {
  const fallback = defaultSalesPageUrl(baseUrl(deps), slug);
  const target = new URL(salesPageUrl && isApprovedUrl(salesPageUrl, hosts) ? salesPageUrl : fallback);
  for (const [k, v] of Object.entries(params)) target.searchParams.set(k, v);
  if (clickId) target.searchParams.set('nlc', signClickId(clickId, deps.config.ipHashSecret));
  return target.toString();
}

export async function handleGo(deps: Deps, req: GoRequest): Promise<GoResponse> {
  const url = new URL(req.url);
  const marketplace = `${baseUrl(deps)}/marketplace`;
  const slug = decodeURIComponent(url.pathname.replace(/^\/go\/?/, '').split('/')[0] ?? '').toLowerCase();
  if (!SLUG_RE.test(slug) || slug.length > 80) return { location: marketplace, setCookie: null, recorded: false };

  const params = forwardedParams(url);
  const hosts = await approvedHosts(deps);
  const publicId = parsePublicId(url.searchParams.get('ref'));
  const own = new URL(baseUrl(deps));
  const secure = own.protocol === 'https:';

  // Unreferred or bot traffic: route to the sales page without recording anything.
  if (!publicId || isBot(req.method, req.headers)) {
    const product = await deps.repo.getProductBySlug(slug).catch(() => null);
    if (!product || product.status !== 'published') return { location: marketplace, setCookie: null, recorded: false };
    return { location: destination(deps, hosts, product.sales_page_url, product.slug, params, null), setCookie: null, recorded: false };
  }

  const existing = readVisitorCookie(req.headers.get('cookie'));
  const visitorId = existing ?? newVisitorId();
  const setCookie = existing ? null : visitorCookie(visitorId, secure);

  try {
    const result = await deps.repo.recordClick({
      slug,
      publicId,
      visitorId,
      ipHash: hashIp(req.clientIp, deps.config.ipHashSecret),
      device: deviceOf(req.headers.get('user-agent') ?? ''),
      referrerHost: referrerHost(req.headers, own.hostname.toLowerCase()),
      params,
    });
    if (!result) return { location: marketplace, setCookie, recorded: false };
    const clickId = result.eligible ? result.click_id : null;
    return { location: destination(deps, hosts, result.sales_page_url, result.product_slug, params, clickId), setCookie, recorded: Boolean(result.click_id) };
  } catch (err) {
    deps.logger.error('referral click could not be recorded', { slug, err });
    return { location: destination(deps, hosts, null, slug, params, null), setCookie, recorded: false };
  }
}
