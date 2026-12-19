import type { Config } from '@netlify/functions';
import { assertSameOrigin, clientKey, handler, json, readJson } from '../../server/http';
import { runtime } from '../../server/runtime';
import { embeddedCheckout } from '../../server/services/checkout';

// POST /api/checkout/embedded { slug, clickId?, email?, requestId } — starts Stripe Embedded Checkout for
// the on-site /checkout/<slug> page. Returns the session's client secret, the publishable key and the
// product summary shown next to the payment form. Price and affiliate credit are resolved on the server.
export default handler(['POST'], async (req) => {
  const { deps, env } = runtime();
  assertSameOrigin(req, env.APP_BASE_URL);
  return json(await embeddedCheckout(deps, await readJson(req), { clientKey: clientKey(req), cookieHeader: req.headers.get('cookie') }));
});

export const config: Config = { path: '/api/checkout/embedded' };
