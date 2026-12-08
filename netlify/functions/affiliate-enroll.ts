import type { Config } from '@netlify/functions';
import { uuidSchema } from '../../shared/schemas';
import { badRequest, tooManyRequests } from '../../server/errors';
import { assertSameOrigin, handler, json, readJson, requireUser } from '../../server/http';
import { runtime } from '../../server/runtime';
import { enrollForUser } from '../../server/services/affiliates';

export default handler(['POST'], async (req) => {
  const { deps, env } = runtime();
  assertSameOrigin(req, env.APP_BASE_URL);
  const user = await requireUser(req, env.SUPABASE_URL, env.SUPABASE_ANON_KEY);
  if (!(await deps.repo.rateLimit(`enroll:${user.id}`, 60, 600))) throw tooManyRequests();
  const body = (await readJson(req)) as { productId?: unknown };
  const productId = uuidSchema.safeParse(body.productId);
  if (!productId.success) throw badRequest('Invalid product.');
  return json({ enrollment: await enrollForUser(deps, user, productId.data) });
});

export const config: Config = { path: '/api/affiliate/enroll' };
