// Post-payment delivery for hosted AND external thank-you pages.
//
//   Stripe Checkout ─► GET /api/checkout/complete?session_id=cs_…   (success_url)
//        1. the server retrieves the session from Stripe (never trusts the browser)
//        2. if Stripe says it is paid, the order is fulfilled now (idempotent — the webhook may be late)
//        3. a short-lived access token (stored only as a hash) is issued for this order
//        4. redirect to the product's approved thank-you page  ?nl_access=<token>
//           (or the hosted /checkout/success page when none is configured or payment is still processing)
//   The thank-you page shows a Download button (embed script) that opens /access?t=<token> on this site,
//   where files are served through signed R2 URLs that expire in minutes. A thank-you page on its own
//   never authorizes anything: only the token minted after Stripe confirmed payment does.
import type Stripe from 'stripe';
import { isApprovedUrl } from '../../shared/urls';
import type { Deps } from '../deps';
import { baseUrl, nowOf } from '../deps';
import { badRequest } from '../errors';
import { approvedHosts } from './domains';
import { fulfillSession } from './stripeWebhook';
import { generateAccessToken, hashToken } from './tokens';

export const ACCESS_TOKEN_TTL_MS = 24 * 3600_000;

export async function issueAccessToken(deps: Deps, orderId: string): Promise<string> {
  const { token, hash } = generateAccessToken();
  await deps.repo.createDeliveryToken(orderId, hash, new Date(nowOf(deps).getTime() + ACCESS_TOKEN_TTL_MS).toISOString());
  return token;
}

export async function orderForAccessToken(deps: Deps, token: string) {
  if (typeof token !== 'string' || token.length < 20 || token.length > 200) return null;
  const row = await deps.repo.findDeliveryToken(hashToken(token));
  if (!row || Date.parse(row.expires_at) <= nowOf(deps).getTime()) return null;
  return deps.repo.getOrder(row.order_id);
}

/** Handles Stripe's success_url and returns where to send the buyer. */
export async function completeCheckout(deps: Deps, sessionId: string): Promise<string> {
  const base = baseUrl(deps);
  if (!/^cs_[A-Za-z0-9_]{6,200}$/.test(sessionId)) throw badRequest('Invalid session.');
  const hosted = `${base}/checkout/success?session_id=${encodeURIComponent(sessionId)}`;

  let session: Stripe.Checkout.Session;
  try {
    session = await deps.stripe.retrieveCheckoutSession(sessionId);
  } catch (err) {
    // Stripe unreachable: the hosted page polls for the webhook instead.
    deps.logger.warn('could not retrieve checkout session on return', { err });
    return hosted;
  }
  if (session.mode !== 'payment' || !session.metadata?.product_id) return hosted;
  const paid = session.payment_status === 'paid' || session.payment_status === 'no_payment_required';
  if (!paid) return hosted; // delayed payment methods: the hosted page shows "processing"

  const order = await fulfillSession(deps, session); // idempotent with the webhook
  if (order.fulfillment_status !== 'fulfilled') return hosted;

  const product = await deps.repo.getProductById(order.product_id);
  const token = await issueAccessToken(deps, order.id);
  if (product?.thank_you_page_url && isApprovedUrl(product.thank_you_page_url, await approvedHosts(deps))) {
    const u = new URL(product.thank_you_page_url);
    u.searchParams.set('nl_access', token);
    return u.toString();
  }
  return `${hosted}&access=${encodeURIComponent(token)}`;
}

/** Minimal, PII-free summary for the thank-you page widget. */
export async function accessSummary(deps: Deps, token: string) {
  const order = await orderForAccessToken(deps, token);
  if (!order) return { valid: false as const };
  const product = await deps.repo.getProductById(order.product_id);
  const ent = await deps.repo.getEntitlementByOrder(order.id);
  return {
    valid: true as const,
    productName: product?.name ?? 'Your purchase',
    status: ent?.status === 'active' ? ('ready' as const) : ('unavailable' as const),
    downloadUrl: `${baseUrl(deps)}/access?t=${encodeURIComponent(token)}`,
  };
}
