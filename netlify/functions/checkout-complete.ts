import type { Config } from '@netlify/functions';
import { createLogger } from '../../server/logger';
import { runtime } from '../../server/runtime';
import { completeCheckout } from '../../server/services/delivery';

// GET /api/checkout/complete?session_id=cs_… — Stripe's success_url. Verifies the session with Stripe,
// fulfils the order if the webhook has not arrived yet (idempotent), issues a short-lived access token and
// redirects to the product's thank-you page (or the hosted one).
export default async (req: Request) => {
  const url = new URL(req.url);
  const sessionId = url.searchParams.get('session_id') ?? '';
  const hosted = new URL(`/checkout/success?session_id=${encodeURIComponent(sessionId)}`, req.url).toString();
  try {
    const { deps } = runtime();
    const location = await completeCheckout(deps, sessionId);
    return new Response(null, { status: 303, headers: { Location: location, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex' } });
  } catch (err) {
    createLogger({ path: '/api/checkout/complete' }).error('checkout completion failed; falling back to hosted page', { err });
    return new Response(null, { status: 303, headers: { Location: hosted, 'Cache-Control': 'no-store' } });
  }
};

export const config: Config = { path: '/api/checkout/complete' };
