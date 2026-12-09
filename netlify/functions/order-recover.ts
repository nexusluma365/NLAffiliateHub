import type { Config } from '@netlify/functions';
import { assertSameOrigin, clientKey, handler, json, readJson } from '../../server/http';
import { runtime } from '../../server/runtime';
import { recoverDownloadsByEmail } from '../../server/services/downloads';

// POST /api/order/recover { email } -> emails fresh download links to that address (same response either way).
export default handler(['POST'], async (req) => {
  const { deps, env } = runtime();
  assertSameOrigin(req, env.APP_BASE_URL);
  return json(await recoverDownloadsByEmail(deps, await readJson(req), clientKey(req)));
});

export const config: Config = { path: '/api/order/recover' };
