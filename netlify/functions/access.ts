import type { Config } from '@netlify/functions';
import { safeHttpsHost } from '../../shared/urls';
import { clientKey, handler, json } from '../../server/http';
import { runtime } from '../../server/runtime';
import { tooManyRequests } from '../../server/errors';
import { accessSummary } from '../../server/services/delivery';
import { approvedHosts } from '../../server/services/domains';

// GET /api/access?t=<access token> — summary for the thank-you page widget (product name + download link).
// Cross-origin reads are allowed only from approved sales/thank-you domains. No customer data is returned.
export default handler(['GET', 'OPTIONS'], async (req) => {
  const { deps } = runtime();
  const origin = req.headers.get('origin');
  const host = safeHttpsHost(origin);
  const cors: Record<string, string> = { Vary: 'Origin' };
  if (origin && host && (await approvedHosts(deps)).includes(host)) {
    cors['Access-Control-Allow-Origin'] = origin;
    cors['Access-Control-Allow-Methods'] = 'GET';
  }
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (!(await deps.repo.rateLimit(`access:${clientKey(req)}`, 60, 600))) throw tooManyRequests();
  const token = new URL(req.url).searchParams.get('t') ?? '';
  return json(await accessSummary(deps, token), 200, cors);
});

export const config: Config = { path: '/api/access' };
