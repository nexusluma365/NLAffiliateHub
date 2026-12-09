import type { Config } from '@netlify/functions';
import { handler, json } from '../../server/http';
import { runtime } from '../../server/runtime';
import { processConnectEvent } from '../../server/services/connectWebhook';

// Stripe "Connected accounts" webhook. Raw body is required for signature verification.
export default handler(['POST'], async (req, { log }) => {
  const { deps } = runtime();
  const signature = req.headers.get('stripe-signature');
  const raw = await req.text();
  if (!signature) return json({ error: 'Missing signature' }, 400);
  let event;
  try {
    event = deps.stripe.constructConnectEvent(raw, signature);
  } catch (err) {
    log.warn('stripe connect signature verification failed', { err });
    return json({ error: 'Invalid signature' }, 400);
  }
  return json({ received: true, outcome: await processConnectEvent(deps, event) });
});

export const config: Config = { path: '/api/webhooks/stripe-connect' };
