import type Stripe from 'stripe';
import { formatMoney } from '../../shared/money';
import { sanitizeReferralId } from '../../shared/referral';
import { basicEmail, purchaseEmail } from '../clients/email';
import { notifyAffiliate, raiseAlert, sendCustomerEmail } from './notify';
import type { Deps } from '../deps';
import { nowOf } from '../deps';
import type { Order } from '../repo/types';
import { generateAccessToken } from './tokens';

export const HANDLED_STRIPE_EVENTS = [
  'checkout.session.completed',
  'checkout.session.async_payment_succeeded',
  'checkout.session.async_payment_failed',
  'checkout.session.expired',
  'charge.refunded',
  'charge.dispute.created',
  'charge.dispute.closed',
] as const;

export type WebhookOutcome = 'processed' | 'duplicate' | 'ignored';

/**
 * Idempotent processing of a signature-verified Stripe event.
 * - Duplicate deliveries of a processed event are skipped (webhook_events unique key).
 * - Retries after a failure re-run safely: orders are unique per session, entitlements per order.
 * Throws on failure so the HTTP layer returns 500 and Stripe retries.
 */
export async function processStripeEvent(deps: Deps, event: Stripe.Event): Promise<WebhookOutcome> {
  const state = await deps.repo.beginWebhookEvent('stripe', event.id, event.type);
  if (state === 'already_processed') return 'duplicate';

  if (!(HANDLED_STRIPE_EVENTS as readonly string[]).includes(event.type)) {
    await deps.repo.finishWebhookEvent('stripe', event.id, 'ignored');
    return 'ignored';
  }

  try {
    switch (event.type) {
      case 'checkout.session.completed':
      case 'checkout.session.async_payment_succeeded': {
        const session = event.data.object as Stripe.Checkout.Session;
        if (session.mode !== 'payment') break;
        if (session.payment_status === 'paid' || session.payment_status === 'no_payment_required') {
          await fulfillSession(deps, session);
        } else {
          await recordPendingSession(deps, session); // delayed payment method: wait for async_payment_succeeded
        }
        break;
      }
      case 'checkout.session.async_payment_failed': {
        const session = event.data.object as Stripe.Checkout.Session;
        const order = await deps.repo.getOrderBySession(session.id);
        if (order) await deps.repo.updateOrder(order.id, { payment_status: 'failed', fulfillment_status: 'failed' });
        break;
      }
      case 'checkout.session.expired':
        break; // nothing was created for unpaid sessions
      case 'charge.refunded':
        await handleRefund(deps, event.data.object as Stripe.Charge);
        break;
      case 'charge.dispute.created':
        await handleDispute(deps, event.data.object as Stripe.Dispute, 'created');
        break;
      case 'charge.dispute.closed':
        await handleDispute(deps, event.data.object as Stripe.Dispute, 'closed');
        break;
    }
    await deps.repo.finishWebhookEvent('stripe', event.id, 'processed');
    return 'processed';
  } catch (err) {
    deps.logger.error('stripe event processing failed', { eventId: event.id, type: event.type, err });
    await deps.repo.finishWebhookEvent('stripe', event.id, 'failed', (err as Error).message).catch(() => {});
    await raiseAlert(deps, {
      dedupe_key: `webhook:stripe:${event.type}`,
      severity: 'critical',
      category: 'webhook',
      title: `Stripe webhook failing: ${event.type}`,
      message: `Event ${event.id} could not be processed: ${(err as Error).message}. Stripe will retry automatically.`,
      recommended_action: 'Check the function logs for this event. Stripe retries for up to 3 days; once a retry succeeds the next health check resolves this alert.',
    });
    throw err;
  }
}

function idOf(v: string | { id: string } | null | undefined): string | null {
  if (!v) return null;
  return typeof v === 'string' ? v : v.id;
}

async function upsertOrderForSession(deps: Deps, session: Stripe.Checkout.Session, paid: boolean): Promise<Order> {
  const productId = session.metadata?.product_id;
  if (!productId) throw new Error(`session ${session.id} has no product_id metadata`);
  const product = await deps.repo.getProductById(productId);
  if (!product) throw new Error(`session ${session.id} references unknown product ${productId}`);

  const email = session.customer_details?.email ?? session.customer_email;
  const stripeCustomerId = idOf(session.customer);
  const customer = email
    ? await deps.repo.upsertCustomer({ email, full_name: session.customer_details?.name ?? null, stripe_customer_id: stripeCustomerId })
    : null;

  const expected = Number(session.metadata?.expected_amount_cents);
  if (Number.isFinite(expected) && session.amount_total != null && session.amount_total !== expected) {
    deps.logger.warn('session amount differs from product price at checkout time', { sessionId: session.id, expected, actual: session.amount_total });
  }

  const referral = sanitizeReferralId(session.client_reference_id) ?? sanitizeReferralId(session.metadata?.rewardful_referral);
  const { order } = await deps.repo.upsertOrder({
    customer_id: customer?.id ?? null,
    stripe_customer_id: stripeCustomerId,
    product_id: product.id,
    stripe_checkout_session_id: session.id,
    stripe_payment_intent_id: idOf(session.payment_intent),
    amount_cents: session.amount_total ?? product.price_cents,
    currency: session.currency ?? product.currency,
    payment_status: paid ? 'paid' : 'pending',
    fulfillment_status: 'pending',
    rewardful_referral_id: referral,
  });

  if (paid && order.payment_status === 'pending') {
    return deps.repo.updateOrder(order.id, { payment_status: 'paid', stripe_payment_intent_id: idOf(session.payment_intent) });
  }
  return order;
}

async function recordPendingSession(deps: Deps, session: Stripe.Checkout.Session) {
  await upsertOrderForSession(deps, session, false);
}

/** Grants access only after Stripe has confirmed payment for this session. */
export async function fulfillSession(deps: Deps, session: Stripe.Checkout.Session): Promise<void> {
  const order = await upsertOrderForSession(deps, session, true);
  if (order.payment_status !== 'paid') {
    deps.logger.warn('not fulfilling order in non-paid state', { orderId: order.id, status: order.payment_status });
    return;
  }
  const product = (await deps.repo.getProductById(order.product_id))!;

  const { token, hash } = generateAccessToken();
  const now = nowOf(deps);
  const { entitlement, created } = await deps.repo.createEntitlement({
    order_id: order.id,
    customer_id: order.customer_id,
    product_id: order.product_id,
    status: 'active',
    access_token_hash: hash,
    max_downloads: product.max_downloads,
    expires_at: product.access_days ? new Date(now.getTime() + product.access_days * 86_400_000).toISOString() : null,
  });

  if (order.rewardful_referral_id && !(await deps.repo.getAttributionByOrder(order.id))) {
    // Rewardful attributes the conversion itself via its Stripe connection; we record the
    // submitted referral and confirm the affiliate when Rewardful reports it. The sales page
    // also passed Rewardful.affiliate.id: we use it only to show the affiliate an immediate,
    // clearly-unverified "sale detected" entry. Rewardful's confirmation overrides it.
    const hint = sanitizeReferralId(session.metadata?.rewardful_affiliate);
    const candidate = hint ? await deps.repo.getAffiliateByRewardfulId(hint) : null;
    await deps.repo.upsertAttribution({
      order_id: order.id,
      affiliate_id: candidate?.id ?? null,
      product_id: order.product_id,
      provider_referral_id: order.rewardful_referral_id,
      attribution_status: 'submitted',
      sale_amount_cents: order.amount_cents,
      currency: order.currency,
      attribution_source: candidate ? 'checkout_candidate' : 'rewardful',
      confirmed_at: null,
    });
    if (candidate) {
      await notifyAffiliate(deps, candidate.id, {
        kind: 'sale_detected',
        title: 'Sale detected — commission verification pending',
        body: `A customer bought ${product.name} (${formatMoney(order.amount_cents, order.currency)}) through your link. Your commission appears as soon as Rewardful confirms it.`,
        productId: product.id,
        dedupeKey: `sale:${order.id}`,
      }).catch((err) => deps.logger.warn('sale notification failed', { err }));
    }
  }

  if (order.fulfillment_status !== 'fulfilled') {
    await deps.repo.updateOrder(order.id, { fulfillment_status: 'fulfilled' });
  }

  if (created) {
    const customer = order.customer_id ? await deps.repo.getCustomer(order.customer_id) : null;
    if (customer) {
      const downloadUrl = `${deps.config.appBaseUrl.replace(/\/$/, '')}/order/${order.id}/download?token=${token}`;
      // Access is already granted; on failure the customer can request a fresh link and an alert is raised.
      await sendCustomerEmail(deps, customer.email, 'purchase', purchaseEmail({ productName: product.name, downloadUrl, supportEmail: deps.config.supportEmail }), order.id);
    }
    deps.logger.info('order fulfilled', { orderId: order.id, entitlementId: entitlement.id });
  }
}

async function handleRefund(deps: Deps, charge: Stripe.Charge) {
  const pi = idOf(charge.payment_intent);
  if (!pi) return;
  const order = await deps.repo.getOrderByPaymentIntent(pi);
  if (!order) {
    deps.logger.warn('refund for unknown order', { paymentIntent: pi });
    return;
  }
  const fullyRefunded = charge.refunded || charge.amount_refunded >= charge.amount;
  const newlyRefunded = charge.amount_refunded > order.refunded_amount_cents;
  await deps.repo.updateOrder(order.id, {
    payment_status: fullyRefunded ? 'refunded' : 'partially_refunded',
    refunded_amount_cents: charge.amount_refunded,
    ...(fullyRefunded ? { fulfillment_status: 'revoked' as const } : {}),
  });
  if (fullyRefunded) {
    const ent = await deps.repo.getEntitlementByOrder(order.id);
    if (ent && ent.status !== 'revoked') {
      await deps.repo.updateEntitlement(ent.id, { status: 'revoked', revoked_at: nowOf(deps).toISOString(), revoke_reason: 'refunded' });
    }
    const attr = await deps.repo.getAttributionByOrder(order.id);
    if (attr) await deps.repo.upsertAttribution({ ...attr, attribution_status: 'reversed' });
  }
  if (newlyRefunded && order.customer_id) {
    const customer = await deps.repo.getCustomer(order.customer_id);
    const product = await deps.repo.getProductById(order.product_id);
    if (customer) {
      await sendCustomerEmail(deps, customer.email, 'refund', basicEmail({
        subject: `Refund processed: ${product?.name ?? 'your purchase'}`,
        heading: 'Your refund has been processed',
        paragraphs: [
          `We refunded ${formatMoney(charge.amount_refunded, charge.currency)} for ${product?.name ?? 'your purchase'}. Depending on your bank it can take 5–10 business days to appear.`,
          fullyRefunded ? 'Because the order was fully refunded, access to the download has ended.' : 'This was a partial refund, so your access to the download continues.',
        ],
        footer: `Questions? ${deps.config.supportEmail}`,
      }), order.id);
    }
  }
  // Commission adjustments are made by Rewardful from the same Stripe refund and
  // arrive via commission.updated / commission.voided webhooks.
}

async function handleDispute(deps: Deps, dispute: Stripe.Dispute, phase: 'created' | 'closed') {
  const pi = idOf(dispute.payment_intent);
  const order = pi ? await deps.repo.getOrderByPaymentIntent(pi) : null;
  if (!order) return;
  const ent = await deps.repo.getEntitlementByOrder(order.id);
  if (phase === 'created') {
    await deps.repo.updateOrder(order.id, { payment_status: 'disputed', fulfillment_status: 'suspended' });
    if (ent && ent.status === 'active') await deps.repo.updateEntitlement(ent.id, { status: 'suspended', revoke_reason: 'dispute_open' });
    return;
  }
  if (dispute.status === 'won') {
    await deps.repo.updateOrder(order.id, { payment_status: 'paid', fulfillment_status: 'fulfilled' });
    if (ent && ent.status === 'suspended') await deps.repo.updateEntitlement(ent.id, { status: 'active', revoke_reason: null });
  } else if (dispute.status === 'lost') {
    await deps.repo.updateOrder(order.id, { payment_status: 'refunded', refunded_amount_cents: dispute.amount, fulfillment_status: 'revoked' });
    if (ent) await deps.repo.updateEntitlement(ent.id, { status: 'revoked', revoked_at: nowOf(deps).toISOString(), revoke_reason: 'chargeback' });
    const attr = await deps.repo.getAttributionByOrder(order.id);
    if (attr) await deps.repo.upsertAttribution({ ...attr, attribution_status: 'reversed' });
  }
}

