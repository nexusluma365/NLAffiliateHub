import type { Config } from '@netlify/functions';
import { handler, json } from '../../server/http';
import { runtime } from '../../server/runtime';
import { orderStatusForSession } from '../../server/services/downloads';

export default handler(['GET'], async (req) => {
  const { deps } = runtime();
  const sessionId = new URL(req.url).searchParams.get('session_id') ?? '';
  return json(await orderStatusForSession(deps, sessionId));
});

export const config: Config = { path: '/api/order-status' };
