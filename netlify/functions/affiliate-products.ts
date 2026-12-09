import type { Config } from '@netlify/functions';
import { removeProductSchema, selectProductSchema } from '../../shared/schemas';
import { badRequest, tooManyRequests } from '../../server/errors';
import { assertSameOrigin, handler, json, readJson, requireUser } from '../../server/http';
import { runtime } from '../../server/runtime';
import { removeProductForUser, selectProductForUser } from '../../server/services/affiliates';

// POST /api/affiliate/products/select  { productId, replaceProductId? } -> enrollment with tracking link
// POST /api/affiliate/products/remove  { productId }                    -> stop promoting (history kept)
export default handler(['POST'], async (req) => {
  const { deps, env } = runtime();
  assertSameOrigin(req, env.APP_BASE_URL);
  const user = await requireUser(req, env.SUPABASE_URL, env.SUPABASE_ANON_KEY);
  if (!(await deps.repo.rateLimit(`products:${user.id}`, 60, 600))) throw tooManyRequests();
  const body = await readJson(req);
  if (new URL(req.url).pathname.endsWith('/remove')) {
    const parsed = removeProductSchema.safeParse(body);
    if (!parsed.success) throw badRequest('Invalid product.');
    return json(await removeProductForUser(deps, user, parsed.data.productId));
  }
  const parsed = selectProductSchema.safeParse(body);
  if (!parsed.success) throw badRequest('Invalid product.');
  return json({ enrollment: await selectProductForUser(deps, user, parsed.data.productId, parsed.data.replaceProductId) });
});

export const config: Config = { path: ['/api/affiliate/products/select', '/api/affiliate/products/remove'] };
