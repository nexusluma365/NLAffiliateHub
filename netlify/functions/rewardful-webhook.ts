import type { Config } from '@netlify/functions';
import { verifyRewardfulSignature } from '../../server/clients/rewardful';
import { handler, json } from '../../server/http';
import { runtime } from '../../server/runtime';
import { processRewardfulEvent, type RewardfulWebhookBody } from '../../server/services/rewardfulWebhook';

export default handler(['POST'], async (req, { log }) => {
  const { deps, env } = runtime();
  const raw = await req.text();
  const ok = await verifyRewardfulSignature(raw, req.headers.get('x-rewardful-signature'), env.REWARDFUL_WEBHOOK_SECRET);
  if (!ok) {
    log.warn('rewardful signature verification failed');
    return json({ error: 'Invalid signature' }, 401);
  }
  let body: RewardfulWebhookBody;
  try {
    body = JSON.parse(raw) as RewardfulWebhookBody;
  } catch {
    return json({ error: 'Malformed JSON' }, 400);
  }
  const outcome = await processRewardfulEvent(deps, body);
  return json({ received: true, outcome });
});

export const config: Config = { path: '/api/webhooks/rewardful' };
