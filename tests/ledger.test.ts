// Tests D, E, F and payouts: Stripe webhook → order → commission ledger → payout.
// Stripe is SIMULATED (tests/helpers.ts FakeStripe); the matching SQL functions are verified
// against real PostgreSQL by `npm run test:db`.
import { describe, expect, it } from 'vitest';
import { commissionAfterRefund, commissionForSale } from '../shared/money';
import { onboardAffiliate, selectProductForUser, setAffiliateStatus } from '../server/services/affiliates';
import { createCheckoutSession } from '../server/services/checkout';
import { runLedgerJobs } from '../server/services/commissions';
import { describeDownloads, orderStatusForSession } from '../server/services/downloads';
import { cancelPayout, markPayoutPaid, refreshConnectStatus, runPayouts, savePayoutSettings } from '../server/services/payouts';
import { processStripeEvent } from '../server/services/stripeWebhook';
import { addAffiliateUser, addProduct, clickLink, makeDeps, sessionFromCheckout, stripeEvent, tokenFromEmail } from './helpers';

const DAY = 86_400_000;

/** Affiliate promoting a $97 / 50% product, and a referred customer who has reached Stripe Checkout. */
async function referredCheckout(opts: { customerEmail?: string } = {}) {
  const ctx = makeDeps();
  const product = addProduct(ctx.repo, { slug: 'smart-credit', name: 'Smart Credit DIY Playbook', price_cents: 9700, commission_value: 5000, commission_display: '50%' });
  await ctx.repo.insertAsset({ product_id: product.id, asset_type: 'deliverable', storage_key: 'products/sc/deliverable/playbook.pdf', file_name: 'playbook.pdf', mime_type: 'application/pdf', file_size: 10, verified: true });
  const { user, affiliate, profile } = addAffiliateUser(ctx.repo);
  await onboardAffiliate(ctx.deps, user);
  await selectProductForUser(ctx.deps, user, product.id);
  const click = await clickLink(ctx.repo, 'smart-credit', ctx.repo.affiliates.get(affiliate.id)!.public_id);
  await createCheckoutSession(ctx.deps, { slug: 'smart-credit', requestId: 'press-0001' }, { clientKey: 'k', cookieHeader: click.cookie });
  const session = sessionFromCheckout(ctx.stripe, 1, { customer_details: { email: opts.customerEmail ?? 'buyer@example.com', name: 'Buyer' } } as never);
  ctx.mailer.sent.length = 0;
  return { ...ctx, product, user, affiliate, profile, session };
}

async function paid(opts: { customerEmail?: string } = {}) {
  const ctx = await referredCheckout(opts);
  await processStripeEvent(ctx.deps, stripeEvent('evt_paid', 'checkout.session.completed', ctx.session));
  const order = (await ctx.repo.getOrderBySession(ctx.session.id))!;
  return { ...ctx, order };
}

describe('commission math (integer cents)', () => {
  it('$97 at 50% is $48.50; fixed commissions are capped at the sale; refunds are proportional', () => {
    expect(commissionForSale(9700, 'percentage', 5000)).toBe(4850);
    expect(commissionForSale(102_700, 'percentage', 3000)).toBe(30_810);
    expect(commissionForSale(1000, 'fixed', 5000)).toBe(1000);
    expect(commissionAfterRefund(4850, 9700, 4850)).toBe(2425);
    expect(commissionAfterRefund(4850, 9700, 9700)).toBe(0);
    expect(commissionAfterRefund(4851, 9700, 1)).toBe(4850); // rounds down, never overpays
  });
});

describe('Test D — successful referred purchase', () => {
  it('creates exactly one paid order, one entitlement, one $48.50 pending commission and the emails', async () => {
    const { deps, repo, mailer, order, affiliate, product, session } = await paid();
    expect(order).toMatchObject({ payment_status: 'paid', fulfillment_status: 'fulfilled', amount_cents: 9700, affiliate_id: affiliate.id, stripe_fee_cents: 311, stripe_charge_id: 'ch_pi_cs_test_1' });
    expect(repo.orders.size).toBe(1);
    const c = (await repo.getCommissionByOrder(order.id))!;
    expect(c).toMatchObject({ amount_cents: 4850, basis_cents: 9700, commission_value: 5000, status: 'pending', affiliate_id: affiliate.id, product_id: product.id });
    expect(Date.parse(c.hold_until!)).toBeGreaterThan(Date.now() + 29 * DAY);
    expect(repo.ledger).toHaveLength(1);
    expect(mailer.sent.find((m) => m.to === 'buyer@example.com')?.subject).toContain('Your purchase');
    expect(mailer.sent.find((m) => m.to === 'alice@example.com')?.subject).toBe('You earned a $48.50 commission');
    expect(repo.notifications.some((n) => n.kind === 'commission_earned' && n.affiliate_id === affiliate.id)).toBe(true);
    // Thank-you page can open the download directly; the emailed link works too.
    const status = await orderStatusForSession(deps, session.id);
    expect(status).toMatchObject({ found: true, paymentStatus: 'paid', fulfillmentStatus: 'fulfilled', orderId: order.id });
    await expect(describeDownloads(deps, { orderId: order.id, sessionId: session.id }, null)).resolves.toMatchObject({ productName: 'Smart Credit DIY Playbook' });
    const token = tokenFromEmail(mailer.sent.find((m) => m.to === 'buyer@example.com')!.text);
    await expect(describeDownloads(deps, { orderId: order.id, token }, null)).resolves.toBeTruthy();
  });

  it('duplicate and replayed webhooks never duplicate the order, commission, ledger entry or emails', async () => {
    const { deps, repo, mailer, session } = await paid();
    expect(await processStripeEvent(deps, stripeEvent('evt_paid', 'checkout.session.completed', session))).toBe('duplicate');
    await processStripeEvent(deps, stripeEvent('evt_paid_2', 'checkout.session.async_payment_succeeded', session));
    expect(repo.orders.size).toBe(1);
    expect(repo.commissions.size).toBe(1);
    expect(repo.ledger).toHaveLength(1);
    expect(mailer.sent).toHaveLength(2);
  });

  it('a later change to the product commission does not alter the recorded commission', async () => {
    const { repo, product, order } = await paid();
    repo.products.get(product.id)!.commission_value = 1000;
    expect((await repo.getCommissionByOrder(order.id))!.amount_cents).toBe(4850);
  });

  it('the commission snapshot is taken at checkout: a rate change between checkout and payment is ignored', async () => {
    const ctx = await referredCheckout();
    ctx.repo.products.get(ctx.product.id)!.commission_value = 9000;
    await processStripeEvent(ctx.deps, stripeEvent('evt', 'checkout.session.completed', ctx.session));
    expect([...ctx.repo.commissions.values()][0].amount_cents).toBe(4850);
  });

  it('commission is calculated on the amount excluding sales tax', async () => {
    const ctx = await referredCheckout();
    const taxed = { ...ctx.session, amount_total: 10_476, total_details: { amount_discount: 0, amount_shipping: 0, amount_tax: 776 } };
    await processStripeEvent(ctx.deps, stripeEvent('evt', 'checkout.session.completed', taxed));
    const order = [...ctx.repo.orders.values()][0];
    expect(order).toMatchObject({ amount_cents: 10_476, tax_cents: 776 });
    expect([...ctx.repo.commissions.values()][0]).toMatchObject({ basis_cents: 9700, amount_cents: 4850 });
  });

  it('self-referrals and affiliates suspended before payment earn nothing (the sale is still fulfilled)', async () => {
    const self = await paid({ customerEmail: 'ALICE@example.com' });
    expect(self.order).toMatchObject({ affiliate_id: null, attribution_note: 'self_referral', fulfillment_status: 'fulfilled' });
    expect(self.repo.commissions.size).toBe(0);

    const ctx = await referredCheckout();
    await setAffiliateStatus(ctx.deps, 'admin', ctx.affiliate.id, 'suspend');
    await processStripeEvent(ctx.deps, stripeEvent('evt', 'checkout.session.completed', ctx.session));
    expect([...ctx.repo.orders.values()][0]).toMatchObject({ affiliate_id: null, attribution_note: 'affiliate_suspended' });
    expect(ctx.repo.commissions.size).toBe(0);
  });

  it('an unreferred purchase is fulfilled with no commission', async () => {
    const { deps, repo, stripe } = makeDeps();
    const p = addProduct(repo);
    await createCheckoutSession(deps, { slug: p.slug }, { clientKey: 'k', cookieHeader: null });
    await processStripeEvent(deps, stripeEvent('evt', 'checkout.session.completed', sessionFromCheckout(stripe)));
    expect([...repo.orders.values()][0]).toMatchObject({ fulfillment_status: 'fulfilled', affiliate_id: null });
    expect(repo.commissions.size).toBe(0);
  });
});

describe('Test E — failed or cancelled payment', () => {
  it('a delayed payment is not fulfilled or credited until it succeeds; a failed one never is', async () => {
    const ctx = await referredCheckout();
    await processStripeEvent(ctx.deps, stripeEvent('evt_1', 'checkout.session.completed', { ...ctx.session, payment_status: 'unpaid' }));
    const order = (await ctx.repo.getOrderBySession(ctx.session.id))!;
    expect(order.payment_status).toBe('pending');
    expect(await ctx.repo.getEntitlementByOrder(order.id)).toBeNull();
    expect(ctx.repo.commissions.size).toBe(0);
    await expect(orderStatusForSession(ctx.deps, ctx.session.id)).resolves.toMatchObject({ found: true, paymentStatus: 'pending', orderId: null });
    await processStripeEvent(ctx.deps, stripeEvent('evt_2', 'checkout.session.async_payment_failed', { ...ctx.session, payment_status: 'unpaid' }));
    expect((await ctx.repo.getOrder(order.id))!.payment_status).toBe('failed');
    expect([...ctx.repo.checkouts.values()][0].status).toBe('failed');
    expect(ctx.repo.commissions.size).toBe(0);
    await expect(describeDownloads(ctx.deps, { orderId: order.id, sessionId: ctx.session.id }, null)).rejects.toMatchObject({ status: 404 });
  });

  it('a cancelled/expired checkout and a declined card create no order, commission or download', async () => {
    const ctx = await referredCheckout();
    await processStripeEvent(ctx.deps, stripeEvent('evt_pf', 'payment_intent.payment_failed', { id: 'pi_x', metadata: { checkout_id: [...ctx.repo.checkouts.values()][0].id }, last_payment_error: { code: 'card_declined' } }));
    await processStripeEvent(ctx.deps, stripeEvent('evt_exp', 'checkout.session.expired', { ...ctx.session, payment_status: 'unpaid', status: 'expired' }));
    expect([...ctx.repo.checkouts.values()][0]).toMatchObject({ status: 'expired', last_error: 'card_declined' });
    expect(ctx.repo.orders.size).toBe(0);
    expect(ctx.repo.commissions.size).toBe(0);
    expect(ctx.repo.entitlements.size).toBe(0);
    await expect(orderStatusForSession(ctx.deps, ctx.session.id)).resolves.toMatchObject({ found: false, known: true });
  });

  it('the success page alone never grants access (no webhook → no order)', async () => {
    const ctx = await referredCheckout();
    await expect(orderStatusForSession(ctx.deps, ctx.session.id)).resolves.toMatchObject({ found: false });
    expect(ctx.repo.entitlements.size).toBe(0);
  });
});

describe('Test F — refunds and disputes', () => {
  it('a full refund reverses the commission, revokes access and nets the ledger to zero', async () => {
    const { deps, repo, order, mailer } = await paid();
    await processStripeEvent(deps, stripeEvent('evt_r', 'charge.refunded', { id: 'ch_1', payment_intent: order.stripe_payment_intent_id, amount: 9700, amount_refunded: 9700, refunded: true, currency: 'usd' }));
    expect((await repo.getOrder(order.id))!).toMatchObject({ payment_status: 'refunded', fulfillment_status: 'revoked', refunded_amount_cents: 9700 });
    expect((await repo.getEntitlementByOrder(order.id))!.status).toBe('revoked');
    expect((await repo.getCommissionByOrder(order.id))!).toMatchObject({ status: 'reversed', amount_cents: 0, original_amount_cents: 4850 });
    expect(repo.ledger.reduce((a, e) => a + e.amount_cents, 0)).toBe(0);
    expect(mailer.sent.some((m) => m.subject.includes('was reversed'))).toBe(true);
    // replay: nothing changes
    await processStripeEvent(deps, stripeEvent('evt_r2', 'charge.refunded', { id: 'ch_1', payment_intent: order.stripe_payment_intent_id, amount: 9700, amount_refunded: 9700, refunded: true, currency: 'usd' }));
    expect(repo.ledger).toHaveLength(2);
  });

  it('a partial refund reduces the commission proportionally and keeps access', async () => {
    const { deps, repo, order } = await paid();
    await processStripeEvent(deps, stripeEvent('evt_p', 'charge.refunded', { id: 'ch_1', payment_intent: order.stripe_payment_intent_id, amount: 9700, amount_refunded: 4850, refunded: false, currency: 'usd' }));
    expect((await repo.getOrder(order.id))!.payment_status).toBe('partially_refunded');
    expect((await repo.getEntitlementByOrder(order.id))!.status).toBe('active');
    expect((await repo.getCommissionByOrder(order.id))!).toMatchObject({ status: 'pending', amount_cents: 2425 });
  });

  it('a refund that arrives before checkout.session.completed recovers the order first', async () => {
    const ctx = await referredCheckout();
    ctx.stripe.sessionsByPaymentIntent.set(ctx.session.payment_intent as string, ctx.session);
    await processStripeEvent(ctx.deps, stripeEvent('evt_r', 'charge.refunded', { id: 'ch', payment_intent: ctx.session.payment_intent, amount: 9700, amount_refunded: 9700, refunded: true, currency: 'usd' }));
    await processStripeEvent(ctx.deps, stripeEvent('evt_c', 'checkout.session.completed', ctx.session));
    const order = [...ctx.repo.orders.values()][0];
    expect(ctx.repo.orders.size).toBe(1);
    expect(order.payment_status).toBe('refunded');
    expect((await ctx.repo.getCommissionByOrder(order.id))!.status).toBe('reversed');
  });

  it('a dispute holds the commission; won releases it; lost charges it back', async () => {
    const { deps, repo, order } = await paid();
    const pi = order.stripe_payment_intent_id;
    await processStripeEvent(deps, stripeEvent('evt_d1', 'charge.dispute.created', { payment_intent: pi, status: 'needs_response', amount: 9700, balance_transactions: [{ fee: 1500 }] }));
    expect((await repo.getCommissionByOrder(order.id))!).toMatchObject({ status: 'pending', hold_until: null, hold_reason: 'Payment dispute open' });
    expect((await repo.getOrder(order.id))!).toMatchObject({ payment_status: 'disputed', dispute_fee_cents: 1500 });
    repo.clock = () => new Date(Date.now() + 40 * DAY);
    await runLedgerJobs(deps);
    expect((await repo.getCommissionByOrder(order.id))!.status).toBe('pending');
    await processStripeEvent(deps, stripeEvent('evt_d2', 'charge.dispute.closed', { payment_intent: pi, status: 'lost', amount: 9700, balance_transactions: [{ fee: 1500 }] }));
    expect((await repo.getOrder(order.id))!).toMatchObject({ payment_status: 'charged_back', dispute_status: 'lost' });
    expect((await repo.getCommissionByOrder(order.id))!.status).toBe('reversed');
    expect((await repo.getEntitlementByOrder(order.id))!.status).toBe('revoked');
  });
});

describe('Commission approval and payouts', () => {
  async function approved() {
    const ctx = await paid();
    ctx.repo.clock = () => new Date(Date.now() + 31 * DAY);
    expect((await runLedgerJobs(ctx.deps)).approved).toBe(1);
    return ctx;
  }

  it('the hourly job approves commissions after the 30-day hold and notifies once', async () => {
    const ctx = await paid();
    expect((await runLedgerJobs(ctx.deps)).approved).toBe(0);
    ctx.repo.clock = () => new Date(Date.now() + 31 * DAY);
    await runLedgerJobs(ctx.deps);
    await runLedgerJobs(ctx.deps);
    expect((await ctx.repo.getCommissionByOrder(ctx.order.id))!.status).toBe('approved');
    expect(ctx.repo.notifications.filter((n) => n.kind === 'commission_approved')).toHaveLength(1);
    expect(ctx.repo.syncState.get('ledger_jobs')?.status).toBe('ok');
  });

  it('review mode keeps commissions pending until an admin approves them', async () => {
    const ctx = await paid();
    ctx.repo.settings.require_commission_review = true;
    ctx.repo.clock = () => new Date(Date.now() + 31 * DAY);
    await runLedgerJobs(ctx.deps);
    const c = (await ctx.repo.getCommissionByOrder(ctx.order.id))!;
    expect(c.status).toBe('pending');
    expect(await ctx.repo.approveCommission(c.id)).toBe(true);
    expect((await ctx.repo.getCommission(c.id))!.status).toBe('approved');
  });

  it('Stripe Connect: onboarding, then one transfer per payout with an idempotency key', async () => {
    const { deps, repo, stripe, user, affiliate } = await approved();
    const { url } = await savePayoutSettings(deps, user, { method: 'stripe_connect' }) as { url: string };
    expect(url).toContain('connect.stripe.com');
    const acct = repo.affiliates.get(affiliate.id)!.stripe_connect_account_id!;
    // Not finished onboarding yet → skipped, nothing moves.
    expect((await runPayouts(deps, 'admin'))[0]).toMatchObject({ outcome: 'skipped' });
    expect(stripe.transfers).toHaveLength(0);
    stripe.accounts.set(acct, { id: acct, payoutsEnabled: true, detailsSubmitted: true, transfersActive: true });
    expect(await refreshConnectStatus(deps, user)).toMatchObject({ payoutsEnabled: true });
    const [r] = await runPayouts(deps, 'admin');
    expect(r).toMatchObject({ outcome: 'paid', amountCents: 4850 });
    expect(stripe.transfers).toEqual([expect.objectContaining({ amountCents: 4850, destination: acct, idempotencyKey: expect.stringMatching(/^payout:/) })]);
    expect([...repo.commissions.values()][0]).toMatchObject({ status: 'paid' });
    // Running again pays nothing twice.
    expect(await runPayouts(deps, 'admin')).toEqual([]);
    expect(stripe.transfers).toHaveLength(1);
  });

  it('a failed transfer releases the balance, alerts the admin and can be retried', async () => {
    const { deps, repo, stripe, user, affiliate } = await approved();
    await savePayoutSettings(deps, user, { method: 'stripe_connect' });
    const acct = repo.affiliates.get(affiliate.id)!.stripe_connect_account_id!;
    stripe.accounts.set(acct, { id: acct, payoutsEnabled: true, detailsSubmitted: true, transfersActive: true });
    stripe.failTransfers = new Error('Insufficient funds in Stripe account');
    expect((await runPayouts(deps, 'admin'))[0]).toMatchObject({ outcome: 'failed' });
    expect([...repo.commissions.values()][0].status).toBe('approved');
    expect(repo.alerts.get(`payout:failed:${affiliate.id}`)?.severity).toBe('critical');
    stripe.failTransfers = null;
    expect((await runPayouts(deps, 'admin'))[0]).toMatchObject({ outcome: 'paid', amountCents: 4850 });
    expect(repo.alerts.get(`payout:failed:${affiliate.id}`)?.status).toBe('resolved');
  });

  it('manual payouts wait for a payment reference; cancelling returns the balance', async () => {
    const { deps, repo, user } = await approved();
    await savePayoutSettings(deps, user, { method: 'manual', payoutEmail: 'alice-paypal@example.com' });
    const [r] = await runPayouts(deps, 'admin');
    expect(r).toMatchObject({ outcome: 'awaiting_manual_payment', payoutEmail: 'alice-paypal@example.com' });
    const payoutId = (r as { payoutId: string }).payoutId;
    expect([...repo.commissions.values()][0].status).toBe('scheduled');
    await cancelPayout(deps, 'admin', payoutId, 'wrong email');
    expect([...repo.commissions.values()][0].status).toBe('approved');
    const [again] = await runPayouts(deps, 'admin');
    const id2 = (again as { payoutId: string }).payoutId;
    await expect(markPayoutPaid(deps, 'admin', id2, '')).rejects.toMatchObject({ status: 400 });
    await markPayoutPaid(deps, 'admin', id2, 'PAYPAL-7XK2');
    expect(repo.payouts.get(id2)).toMatchObject({ status: 'paid', external_reference: 'PAYPAL-7XK2' });
    expect([...repo.commissions.values()][0].status).toBe('paid');
    await expect(markPayoutPaid(deps, 'admin', id2, 'PAYPAL-7XK2')).rejects.toMatchObject({ status: 409 });
  });

  it('respects the payout minimum and never pays pending commissions', async () => {
    const ctx = await paid();
    await savePayoutSettings(ctx.deps, ctx.user, { method: 'manual', payoutEmail: 'a@example.com' });
    expect(await runPayouts(ctx.deps, 'admin')).toEqual([]); // still pending: nothing payable
    ctx.repo.clock = () => new Date(Date.now() + 31 * DAY);
    await runLedgerJobs(ctx.deps);
    ctx.repo.settings.payout_minimum_cents = 10_000;
    expect((await runPayouts(ctx.deps, 'admin'))[0]).toMatchObject({ outcome: 'skipped', reason: expect.stringContaining('minimum') });
  });

  it('a refund after payout creates a negative balance that is deducted from the next payout', async () => {
    const { deps, repo, user, order } = await approved();
    await savePayoutSettings(deps, user, { method: 'manual', payoutEmail: 'a@example.com' });
    const [r] = await runPayouts(deps, 'admin');
    await markPayoutPaid(deps, 'admin', (r as { payoutId: string }).payoutId, 'REF-1');
    await processStripeEvent(deps, stripeEvent('evt_r', 'charge.refunded', { id: 'ch', payment_intent: order.stripe_payment_intent_id, amount: 9700, amount_refunded: 9700, refunded: true, currency: 'usd' }));
    expect((await repo.getCommissionByOrder(order.id))!.status).toBe('reversed');
    expect((await repo.listPayableBalances())[0].available_cents).toBe(-4850);
    expect(await runPayouts(deps, 'admin')).toEqual([]);
  });
});
