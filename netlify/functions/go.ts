import type { Config } from '@netlify/functions';
import { createLogger } from '../../server/logger';
import { runtime } from '../../server/runtime';
import { handleGo } from '../../server/services/tracking';

// GET /go/<product-slug>?ref=<NL-AF-000123>  -> records the referral click, sets the first-party
// visitor cookie and redirects (302) to the product's sales page. Always redirects, even on errors.
export default async (req: Request) => {
  const fallback = new URL('/marketplace', req.url).toString();
  try {
    const { deps } = runtime();
    const clientIp = req.headers.get('x-nf-client-connection-ip') ?? req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null;
    const r = await handleGo(deps, { method: req.method, url: req.url, headers: req.headers, clientIp });
    const headers = new Headers({ Location: r.location, 'Cache-Control': 'no-store', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'X-Robots-Tag': 'noindex' });
    if (r.setCookie) headers.append('Set-Cookie', r.setCookie);
    return new Response(null, { status: 302, headers });
  } catch (err) {
    createLogger({ path: '/go' }).error('go redirect failed', { err });
    return new Response(null, { status: 302, headers: { Location: fallback, 'Cache-Control': 'no-store' } });
  }
};

export const config: Config = { path: '/go/*' };
