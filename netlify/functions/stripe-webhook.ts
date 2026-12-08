import type { Config } from '@netlify/functions';
import { handler, json } from '../../server/http';
import { runtime } from '../../server/runtime';
import { processStripeEvent } from '../../server/services/stripeWebhook';

// Raw body is required for signature verification — never JSON.parse before constructEvent.
export default handler(['POST'], async (req, { log }) => {
  const { deps } = runtime();
  const signature = req.headers.get('stripe-signature');
  const raw = await req.text();
  if (!signature) return json({ error: 'Missing signature' }, 400);
  let event;
  try {
    event = deps.stripe.constructEvent(raw, signature);
  } catch (err) {
    log.warn('stripe signature verification failed', { err });
    return json({ error: 'Invalid signature' }, 400);
  }
  const outcome = await processStripeEvent(deps, event); // throws -> 500 -> Stripe retries
  return json({ received: true, outcome });
});

export const config: Config = { path: '/api/webhooks/stripe' };
