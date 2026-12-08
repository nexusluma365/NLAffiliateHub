import type { Config } from '@netlify/functions';
import { assertSameOrigin, handler, json, readJson, requireAdmin, requireUser } from '../../server/http';
import { runtime } from '../../server/runtime';
import { registerExistingAsset, registerUploadedAsset, requestUpload } from '../../server/services/uploads';

// POST /api/admin/uploads            -> presigned PUT URL
// POST /api/admin/uploads/complete   -> verify object in R2 + record asset
// POST /api/admin/uploads/existing   -> register an object already in R2 (HEAD-verified)
export default handler(['POST'], async (req) => {
  const { deps, env } = runtime();
  assertSameOrigin(req, env.APP_BASE_URL);
  const user = await requireUser(req, env.SUPABASE_URL, env.SUPABASE_ANON_KEY);
  await requireAdmin(deps.repo, user);
  const body = await readJson(req);
  const path = new URL(req.url).pathname;
  if (path.endsWith('/complete')) return json(await registerUploadedAsset(deps, user.id, body));
  if (path.endsWith('/existing')) return json(await registerExistingAsset(deps, user.id, body));
  return json(await requestUpload(deps, user.id, body));
});

export const config: Config = { path: ['/api/admin/uploads', '/api/admin/uploads/complete', '/api/admin/uploads/existing'] };
