import type { Config } from '@netlify/functions';
import { clientKey } from '../../server/http';
import { createLogger } from '../../server/logger';
import { runtime } from '../../server/runtime';
import { buyRedirect } from '../../server/services/checkout';

// GET /pay/<product-slug>?nlc=<signed click id>   — the product's permanent, reusable Pay URL
// (/buy/<slug> is kept as an alias). Paste it into the Buy Now button of any approved sales page.
// Every click creates a FRESH Stripe Checkout Session on the server at the database price and redirects
// (303) to Stripe. Affiliate credit comes from the signed click id (added by /embed/nexusluma.js) or the
// first-party visitor cookie. Always redirects, never shows a raw error.
export default async (req: Request) => {
  const fallback = new URL('/marketplace', req.url).toString();
  try {
    const { deps } = runtime();
    const slug = decodeURIComponent(new URL(req.url).pathname.replace(/^\/(pay|buy)\/?/, '').split('/')[0] ?? '').toLowerCase();
    const location = await buyRedirect(deps, { slug, url: req.url, method: req.method, headers: req.headers, clientKey: clientKey(req) });
    return new Response(null, { status: 303, headers: { Location: location, 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'Referrer-Policy': 'strict-origin-when-cross-origin' } });
  } catch (err) {
    createLogger({ path: '/pay' }).error('buy redirect crashed', { err });
    return new Response(null, { status: 303, headers: { Location: fallback, 'Cache-Control': 'no-store' } });
  }
};

export const config: Config = { path: ['/pay/*', '/buy/*'] };
