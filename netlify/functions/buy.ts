import type { Config } from '@netlify/functions';
import { clientKey } from '../../server/http';
import { createLogger } from '../../server/logger';
import { runtime } from '../../server/runtime';
import { buyRedirect } from '../../server/services/checkout';

// GET /buy/<product-slug>?nlc=<signed click id>
// Buy Now link for any approved sales page (hosted or external). Creates the Stripe Checkout Session on the
// server at the database price and redirects (303) to Stripe. Always redirects, never shows a raw error.
export default async (req: Request) => {
  const fallback = new URL('/marketplace', req.url).toString();
  try {
    const { deps } = runtime();
    const slug = decodeURIComponent(new URL(req.url).pathname.replace(/^\/buy\/?/, '').split('/')[0] ?? '').toLowerCase();
    const location = await buyRedirect(deps, { slug, url: req.url, method: req.method, headers: req.headers, clientKey: clientKey(req) });
    return new Response(null, { status: 303, headers: { Location: location, 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'Referrer-Policy': 'strict-origin-when-cross-origin' } });
  } catch (err) {
    createLogger({ path: '/buy' }).error('buy redirect crashed', { err });
    return new Response(null, { status: 303, headers: { Location: fallback, 'Cache-Control': 'no-store' } });
  }
};

export const config: Config = { path: '/buy/*' };
