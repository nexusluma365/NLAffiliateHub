import type { Config } from '@netlify/functions';
import { uuidSchema } from '../../shared/schemas';
import { badRequest } from '../../server/errors';
import { assertSameOrigin, handler, json, readJson, requireAdmin, requireUser } from '../../server/http';
import { runtime } from '../../server/runtime';
import { publishProduct, validateForPublish } from '../../server/services/publish';

// POST { productId, dryRun?: boolean }
export default handler(['POST'], async (req) => {
  const { deps, env } = runtime();
  assertSameOrigin(req, env.APP_BASE_URL);
  const user = await requireUser(req, env.SUPABASE_URL, env.SUPABASE_ANON_KEY);
  await requireAdmin(deps.repo, user);
  const body = (await readJson(req)) as { productId?: unknown; dryRun?: unknown };
  const id = uuidSchema.safeParse(body.productId);
  if (!id.success) throw badRequest('Invalid product.');
  if (body.dryRun === true) {
    const { checks, ok } = await validateForPublish(deps, id.data);
    return json({ published: false, ok, checks });
  }
  return json(await publishProduct(deps, user.id, id.data));
});

export const config: Config = { path: '/api/admin/publish' };
