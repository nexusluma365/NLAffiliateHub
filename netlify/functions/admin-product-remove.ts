import type { Config } from '@netlify/functions';
import { uuidSchema } from '../../shared/schemas';
import { badRequest } from '../../server/errors';
import { assertSameOrigin, handler, json, readJson, requireAdmin, requireUser } from '../../server/http';
import { runtime } from '../../server/runtime';
import { removeProduct } from '../../server/services/publish';

// POST /api/admin/products/remove { productId } -> { outcome: 'deleted' | 'archived' }
export default handler(['POST'], async (req) => {
  const { deps, env } = runtime();
  assertSameOrigin(req, env.APP_BASE_URL);
  const user = await requireUser(req, env.SUPABASE_URL, env.SUPABASE_ANON_KEY);
  await requireAdmin(deps.repo, user);
  const body = (await readJson(req)) as { productId?: unknown };
  const id = uuidSchema.safeParse(body.productId);
  if (!id.success) throw badRequest('Invalid product.');
  return json(await removeProduct(deps, user.id, id.data));
});

export const config: Config = { path: '/api/admin/products/remove' };
