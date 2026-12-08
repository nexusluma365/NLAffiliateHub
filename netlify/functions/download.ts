import type { Config } from '@netlify/functions';
import { assertSameOrigin, clientKey, getAuthUser, handler, json, readJson } from '../../server/http';
import { runtime } from '../../server/runtime';
import { createDownloadUrl, describeDownloads } from '../../server/services/downloads';

// POST { orderId, token? }            -> list of files for this entitlement
// POST { orderId, token?, assetId }   -> short-lived presigned URL for one file
export default handler(['POST'], async (req) => {
  const { deps, env } = runtime();
  assertSameOrigin(req, env.APP_BASE_URL);
  const user = await getAuthUser(req, env.SUPABASE_URL, env.SUPABASE_ANON_KEY);
  const body = (await readJson(req)) as { assetId?: string };
  if (body.assetId) return json(await createDownloadUrl(deps, body, user?.id ?? null, clientKey(req)));
  return json(await describeDownloads(deps, body, user?.id ?? null));
});

export const config: Config = { path: '/api/download' };
