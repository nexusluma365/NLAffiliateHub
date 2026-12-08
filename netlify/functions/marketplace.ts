import type { Config } from '@netlify/functions';
import { handler, json } from '../../server/http';
import { runtime } from '../../server/runtime';
import { listMarketplace } from '../../server/services/marketplace';

export default handler(['GET'], async (req) => {
  const { deps } = runtime();
  const params = Object.fromEntries(new URL(req.url).searchParams.entries());
  return json(await listMarketplace(deps, params), 200, { 'Cache-Control': 'public, max-age=30' });
});

export const config: Config = { path: '/api/marketplace' };
