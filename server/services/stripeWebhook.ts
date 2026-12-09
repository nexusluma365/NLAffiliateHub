import type Stripe from 'stripe';
import { basicEmail, purchaseEmail } from '../clients/email';
import { formatMoney } from '../../shared/money';
import type { Deps } from '../deps';
import { baseUrl, nowOf } from '../deps';
import type { Order } from '../repo/types';
import { adjustCommissionForRefund, attributionForOrder, recordSaleCommission, reverseCommission } from './commissions';
import { raiseAlert, sendCustomerEmail } from './notify';
import { generateAccessToken } from './tokens';

export const HANDLED_STRIPE_EVENTS = [
  'checkout.session.completed',
  'checkout.session.async_payment_succeeded',
  'checkout.session.async_payment_failed',
  'checkout.session.expired',
  'payment_intent.payment_failed',
  'charge.refunded',
  'charge.dispute.created',
  'charge.dispute.closed',
  'transfer.reversed',
] as const;

export type WebhookOutcome = 'processed' | 'duplicate' | 'ignored';

/**
 * Idempotent processing of a signature-verified Stripe event. Stripe is the only source of truth
 * for payment: nothing is fulfilled or credited because of a browser redirect.
 * - Duplicate deliveries of a processed event are skipped (webhook_events unique key).
 * - Retries after a failure re-run safely: orders are unique per session, entitlements and
 *   commissions per order, ledger entries per dedupe key.
 * - Events that arrive before the order exists (a refund before checkout.session.completed)
 *   recover the order from the Checkout Session first.
 * Throws on failure so the HTTP layer returns 500 and Stripe retries.
 */
export async function processStripeEvent(deps: Deps, event: Stripe.Event): Promise<WebhookOutcome> {
  const createdAt = typeof event.created === 'number' ? new Date(event.created * 1000).toISOString() : null;
  const state = await deps.repo.beginWebhookEvent('stripe', event.id, event.type, createdAt);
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
        if (session.mode !== 'payment' || !isOurSession(session)) break;
        if (session.payment_status === 'paid' || session.payment_status === 'no_payment_required') {
          await fulfillSession(deps, session);
        } else {
          await upsertOrderForSession(deps, session, false); // delayed payment method: wait for async_payment_succeeded
        }
        break;
      }
      case 'checkout.session.async_payment_failed': {
        const session = event.data.object as Stripe.Checkout.Session;
        if (!isOurSession(session)) break;
        const order = await deps.repo.getOrderBySession(session.id);
        if (order && order.payment_status === 'pending') await deps.repo.updateOrder(order.id, { payment_status: 'failed', fulfillment_status: 'failed' });
        const checkout = await deps.repo.getCheckoutBySession(session.id);
        if (checkout) await deps.repo.updateCheckout(checkout.id, { status: 'failed', last_error: 'async payment failed' });
        break;
      }
      case 'checkout.session.expired': {
        const session = event.data.object as Stripe.Checkout.Session;
        const checkout = await deps.repo.getCheckoutBySession(session.id);
        if (checkout && checkout.status !== 'completed') await deps.repo.updateCheckout(checkout.id, { status: 'expired' });
        break;
      }
      case 'payment_intent.payment_failed': {
        // The customer stays on Stripe's page and can retry; nothing is created or credited.
        const pi = event.data.object as Stripe.PaymentIntent;
        const checkoutId = pi.metadata?.checkout_id;
        if (checkoutId && (await deps.repo.getCheckout(checkoutId))) {
          await deps.repo.updateCheckout(checkoutId, { last_error: (pi.last_payment_error?.code ?? 'payment_failed').slice(0, 200) });
        }
        break;
      }
      case 'charge.refunded':
        await handleRefund(deps, event.data.object as Stripe.Charge);
        break;
      case 'charge.dispute.created':
        await handleDispute(deps, event.data.object as Stripe.Dispute, 'created');
        break;
      case 'charge.dispute.closed':
        await handleDispute(deps, event.data.object as Stripe.Dispute, 'closed');
        break;
      case 'transfer.reversed': {
        const t = event.data.object as Stripe.Transfer;
        await raiseAlert(deps, {
          dedupe_key: `payout:transfer_reversed:${t.id}`, severity: 'critical', category: 'payouts',
          title: 'An affiliate payout transfer was reversed in Stripe',
          message: `Transfer ${t.id} (${formatMoney(t.amount_reversed, t.currency)}) for payout ${t.metadata?.payout_id ?? 'unknown'} was reversed.`,
          recommended_action: 'Review the payout in Admin → Payouts and Stripe → Connect → Transfers. The ledger still records it as paid; arrange repayment manually.',
        });
        break;
      }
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

/** Sessions created by this platform always carry our product_id metadata. */
function isOurSession(session: Stripe.Checkout.Session): boolean {
  return Boolean(session.metadata?.product_id);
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

  const checkout = (session.metadata?.checkout_id ? await deps.repo.getCheckout(session.metadata.checkout_id) : null)
    ?? (await deps.repo.getCheckoutBySession(session.id));

  const email = session.customer_details?.email ?? session.customer_email;
  const stripeCustomerId = idOf(session.customer);
  const customer = email
    ? await deps.repo.upsertCustomer({ email, full_name: session.customer_details?.name ?? null, stripe_customer_id: stripeCustomerId })
    : null;

  const total = session.amount_total ?? checkout?.unit_amount_cents ?? product.price_cents;
  const expected = Number(session.metadata?.expected_amount_cents);
  if (Number.isFinite(expected) && session.amount_subtotal != null && session.amount_subtotal !== expected) {
    deps.logger.warn('session subtotal differs from product price at checkout time', { sessionId: session.id, expected, actual: session.amount_subtotal });
  }

  const now = nowOf(deps).toISOString();
  const { order } = await deps.repo.upsertOrder({
    customer_id: customer?.id ?? null,
    stripe_customer_id: stripeCustomerId,
    product_id: product.id,
    stripe_checkout_session_id: session.id,
    stripe_payment_intent_id: idOf(session.payment_intent),
    amount_cents: total,
    currency: session.currency ?? product.currency,
    payment_status: paid ? 'paid' : 'pending',
    fulfillment_status: 'pending',
    checkout_id: checkout?.id ?? null,
    affiliate_id: null,
    click_id: null,
    attribution_note: null,
    subtotal_cents: session.amount_subtotal ?? null,
    discount_cents: session.total_details?.amount_discount ?? 0,
    tax_cents: session.total_details?.amount_tax ?? 0,
    stripe_charge_id: null,
    stripe_fee_cents: null,
    net_amount_cents: null,
    dispute_status: null,
    dispute_amount_cents: 0,
    dispute_fee_cents: 0,
    paid_at: paid ? now : null,
  });

  if (paid && (order.payment_status === 'pending' || order.payment_status === 'failed')) {
    return deps.repo.updateOrder(order.id, { payment_status: 'paid', paid_at: order.paid_at ?? now, stripe_payment_intent_id: idOf(session.payment_intent) });
  }
  return order;
}

/** Grants access and credits the affiliate only after Stripe has confirmed payment for this session. */
export async function fulfillSession(deps: Deps, session: Stripe.Checkout.Session): Promise<Order> {
  let order = await upsertOrderForSession(deps, session, true);
  if (order.payment_status !== 'paid' && order.payment_status !== 'partially_refunded') {
    deps.logger.warn('not fulfilling order in non-paid state', { orderId: order.id, status: order.payment_status });
    return order;
  }
  const product = (await deps.repo.getProductById(order.product_id))!;
  const checkout = order.checkout_id ? await deps.repo.getCheckout(order.checkout_id) : null;
  const customer = order.customer_id ? await deps.repo.getCustomer(order.customer_id) : null;

  // Processing fee (may not be available yet for some payment methods; the hourly job backfills it).
  if (order.stripe_fee_cents == null && order.stripe_payment_intent_id) {
    try {
      const d = await deps.stripe.getPaymentDetails(order.stripe_payment_intent_id);
      order = await deps.repo.updateOrder(order.id, { stripe_charge_id: d.chargeId, stripe_fee_cents: d.feeCents, net_amount_cents: d.netCents });
    } catch (err) {
      deps.logger.warn('stripe fee lookup failed; will retry later', { orderId: order.id, err });
    }
  }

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

  // Affiliate commission from the server-side checkout snapshot (never from the browser).
  if (!order.affiliate_id && !order.attribution_note && checkout?.affiliate_id) {
    const { attribution, note } = await attributionForOrder(deps, checkout, customer?.email ?? null);
    order = await deps.repo.updateOrder(order.id, { affiliate_id: attribution?.affiliateId ?? null, click_id: attribution?.clickId ?? null, attribution_note: note });
  }
  if (order.affiliate_id && checkout) {
    await recordSaleCommission(deps, order, {
      affiliateId: order.affiliate_id, clickId: order.click_id, commissionType: checkout.commission_type, commissionValue: checkout.commission_value,
    }, product.name);
  }

  if (order.fulfillment_status !== 'fulfilled') order = await deps.repo.updateOrder(order.id, { fulfillment_status: 'fulfilled' });
  if (checkout && checkout.status !== 'completed') await deps.repo.updateCheckout(checkout.id, { status: 'completed' });

  if (created) {
    if (customer) {
      const downloadUrl = `${baseUrl(deps)}/order/${order.id}/download?token=${token}`;
      // Access is already granted; on failure the customer can request a fresh link and an alert is raised.
      await sendCustomerEmail(deps, customer.email, 'purchase', purchaseEmail({ productName: product.name, downloadUrl, supportEmail: deps.config.supportEmail }), order.id);
    }
    deps.logger.info('order fulfilled', { orderId: order.id, entitlementId: entitlement.id, referred: Boolean(order.affiliate_id) });
  }
  return order;
}

/** Finds the order for a PaymentIntent, recovering it from the Checkout Session if events arrived out of order. */
async function orderForPaymentIntent(deps: Deps, paymentIntentId: string): Promise<Order | null> {
  const existing = await deps.repo.getOrderByPaymentIntent(paymentIntentId);
  if (existing) return existing;
  const session = await deps.stripe.findSessionByPaymentIntent(paymentIntentId);
  if (!session || !isOurSession(session)) return null;
  if (session.payment_status === 'paid' || session.payment_status === 'no_payment_required') return fulfillSession(deps, session);
  return upsertOrderForSession(deps, session, false);
}

async function handleRefund(deps: Deps, charge: Stripe.Charge) {
  const pi = idOf(charge.payment_intent);
  if (!pi) return;
  const order = await orderForPaymentIntent(deps, pi);
  if (!order) {
    deps.logger.info('refund for a payment not created by this platform', { paymentIntent: pi });
    return;
  }
  const fullyRefunded = charge.refunded || charge.amount_refunded >= charge.amount;
  const newlyRefunded = charge.amount_refunded > order.refunded_amount_cents;
  const updated = await deps.repo.updateOrder(order.id, {
    payment_status: fullyRefunded ? 'refunded' : order.payment_status === 'disputed' ? 'disputed' : 'partially_refunded',
    refunded_amount_cents: Math.max(charge.amount_refunded, order.refunded_amount_cents),
    ...(fullyRefunded ? { fulfillment_status: 'revoked' as const } : {}),
  });
  if (fullyRefunded) {
    const ent = await deps.repo.getEntitlementByOrder(order.id);
    if (ent && ent.status !== 'revoked') {
      await deps.repo.updateEntitlement(ent.id, { status: 'revoked', revoked_at: nowOf(deps).toISOString(), revoke_reason: 'refunded' });
    }
  }
  await adjustCommissionForRefund(deps, updated, updated.refunded_amount_cents, fullyRefunded ? 'Order refunded' : 'Order partially refunded');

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
}

function disputeFees(dispute: Stripe.Dispute): number {
  return (dispute.balance_transactions ?? []).reduce((sum, bt) => sum + (typeof bt === 'string' ? 0 : bt.fee ?? 0), 0);
}

async function handleDispute(deps: Deps, dispute: Stripe.Dispute, phase: 'created' | 'closed') {
  const pi = idOf(dispute.payment_intent);
  const order = pi ? await orderForPaymentIntent(deps, pi) : null;
  if (!order) return;
  const ent = await deps.repo.getEntitlementByOrder(order.id);
  const fee = Math.max(disputeFees(dispute), 0);
  if (phase === 'created') {
    await deps.repo.updateOrder(order.id, { payment_status: 'disputed', fulfillment_status: 'suspended', dispute_status: 'open', dispute_amount_cents: dispute.amount, dispute_fee_cents: fee });
    if (ent && ent.status === 'active') await deps.repo.updateEntitlement(ent.id, { status: 'suspended', revoke_reason: 'dispute_open' });
    await deps.repo.holdCommission(order.id, 'Payment dispute open');
    return;
  }
  if (dispute.status === 'won') {
    await deps.repo.updateOrder(order.id, {
      payment_status: order.refunded_amount_cents > 0 ? 'partially_refunded' : 'paid', fulfillment_status: 'fulfilled', dispute_status: 'won', dispute_fee_cents: fee,
    });
    if (ent && ent.status === 'suspended') await deps.repo.updateEntitlement(ent.id, { status: 'active', revoke_reason: null });
    await deps.repo.releaseCommissionHold(order.id);
  } else if (dispute.status === 'lost') {
    const updated = await deps.repo.updateOrder(order.id, { payment_status: 'charged_back', fulfillment_status: 'revoked', dispute_status: 'lost', dispute_amount_cents: dispute.amount, dispute_fee_cents: fee });
    if (ent && ent.status !== 'revoked') await deps.repo.updateEntitlement(ent.id, { status: 'revoked', revoked_at: nowOf(deps).toISOString(), revoke_reason: 'chargeback' });
    await reverseCommission(deps, updated, 'Chargeback (dispute lost)');
  }
}
