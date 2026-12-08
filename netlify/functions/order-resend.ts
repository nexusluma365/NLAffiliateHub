import type { Config } from '@netlify/functions';
import { assertSameOrigin, clientKey, handler, json, readJson } from '../../server/http';
import { runtime } from '../../server/runtime';
import { resendDownloadEmail } from '../../server/services/downloads';

export default handler(['POST'], async (req) => {
  const { deps, env } = runtime();
  assertSameOrigin(req, env.APP_BASE_URL);
  const body = (await readJson(req)) as { sessionId?: string };
  await resendDownloadEmail(deps, String(body.sessionId ?? ''), clientKey(req));
  // Same response whether or not an email was sent (no order enumeration).
  return json({ ok: true });
});

export const config: Config = { path: '/api/order/resend' };
