import type { Config } from '@netlify/functions';
import { assertSameOrigin, clientKey, handler, json, readJson } from '../../server/http';
import { runtime } from '../../server/runtime';
import { createCheckoutSession } from '../../server/services/checkout';

export default handler(['POST'], async (req) => {
  const { deps, env } = runtime();
  assertSameOrigin(req, env.APP_BASE_URL);
  const result = await createCheckoutSession(deps, await readJson(req), { clientKey: clientKey(req), cookieHeader: req.headers.get('cookie') });
  return json({ url: result.url });
});

export const config: Config = { path: '/api/checkout' };
