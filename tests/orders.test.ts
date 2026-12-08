import { describe, expect, it } from 'vitest';
import { createHmac } from 'node:crypto';
import { RewardfulClient, verifyRewardfulSignature } from '../server/clients/rewardful';
import { ProviderError } from '../server/errors';
import { mapCommissionStatus } from '../shared/commissionStatus';
import { onboardAffiliate } from '../server/services/affiliates';
import { syncAllCommissions } from '../server/services/commissions';
import { createDownloadUrl, describeDownloads, resendDownloadEmail } from '../server/services/downloads';
import { processRewardfulEvent } from '../server/services/rewardfulWebhook';
import { processStripeEvent } from '../server/services/stripeWebhook';
import { addAffiliateUser, addProduct, makeDeps, paidSession, stripeEvent } from './helpers';

function tokenFromEmail(text: string) {
  const m = /download\?token=([A-Za-z0-9_-]+)/.exec(text);
  if (!m) throw new Error('no token in email');
  return m[1];
}

async function purchased(opts: Partial<Parameters<typeof addProduct>[1]> = {}) {
  const ctx = makeDeps();
  const product = addProduct(ctx.repo, opts);
  const asset = await ctx.repo.insertAsset({ product_id: product.id, asset_type: 'deliverable', storage_key: `products/${product.id}/deliverable/f.zip`, file_name: 'f.zip', mime_type: 'application/zip', file_size: 10, verified: true });
  await processStripeEvent(ctx.deps, stripeEvent('evt_paid', 'checkout.session.completed', paidSession(product.id)));
  const order = await ctx.repo.getOrderBySession('cs_test_paid_1');
  return { ...ctx, product, asset, order: order!, token: tokenFromEmail(ctx.mailer.sent[0]?.text ?? '') };
}

describe('11 & 12. verified payment creates order and entitlement', () => {
  it('creates a paid, fulfilled order with customer, entitlement, attribution and email', async () => {
    const { repo, mailer, order } = await purchased();
    expect(order.payment_status).toBe('paid');
    expect(order.fulfillment_status).toBe('fulfilled');
    expect(order.amount_cents).toBe(4900);
    expect(order.stripe_payment_intent_id).toBe('pi_123');
    expect([...repo.customers.values()][0]).toMatchObject({ email: 'buyer@example.com', stripe_customer_id: 'cus_123' });
    const ent = await repo.getEntitlementByOrder(order.id);
    expect(ent?.status).toBe('active');
    expect(ent?.access_token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect((await repo.getAttributionByOrder(order.id))?.attribution_status).toBe('submitted');
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0].to).toBe('buyer@example.com');
  });

  it('does NOT fulfil an unpaid (delayed) session until async payment succeeds', async () => {
    const { deps, repo } = makeDeps();
    const p = addProduct(repo);
    const unpaid = paidSession(p.id, { payment_status: 'unpaid' });
    await processStripeEvent(deps, stripeEvent('evt_1', 'checkout.session.completed', unpaid));
    const order = (await repo.getOrderBySession(unpaid.id))!;
    expect(order.payment_status).toBe('pending');
    expect(await repo.getEntitlementByOrder(order.id)).toBeNull();
    await processStripeEvent(deps, stripeEvent('evt_2', 'checkout.session.async_payment_succeeded', paidSession(p.id)));
    expect((await repo.getOrder(order.id))!.payment_status).toBe('paid');
    expect(await repo.getEntitlementByOrder(order.id)).not.toBeNull();
  });
});

describe('13. duplicate webhooks', () => {
  it('the same event twice does not duplicate orders, entitlements or emails', async () => {
    const { deps, repo, mailer, product } = await purchased();
    const again = await processStripeEvent(deps, stripeEvent('evt_paid', 'checkout.session.completed', paidSession(product.id)));
    expect(again).toBe('duplicate');
    // A different event id for the same session (e.g. async_payment_succeeded) is also safe.
    await processStripeEvent(deps, stripeEvent('evt_other', 'checkout.session.async_payment_succeeded', paidSession(product.id)));
    expect(repo.orders.size).toBe(1);
    expect(repo.entitlements.size).toBe(1);
    expect(mailer.sent).toHaveLength(1);
  });
});

describe('14 & 15. downloads', () => {
  it('a customer with the emailed token gets a short-lived signed URL', async () => {
    const { deps, order, token, asset, storage } = await purchased();
    const info = await describeDownloads(deps, { orderId: order.id, token }, null);
    expect(info.files.map((f) => f.id)).toEqual([asset.id]);
    const { url, expiresInSeconds } = await createDownloadUrl(deps, { orderId: order.id, token, assetId: asset.id }, null, 'ip');
    expect(url).toContain('X-Amz-Signature');
    expect(expiresInSeconds).toBe(300);
    expect(storage.signedGets).toEqual([asset.storage_key]);
  });

  it('a signed-in customer linked to the order can download without the token', async () => {
    const { deps, repo, order, asset } = await purchased();
    const customer = (await repo.getCustomer(order.customer_id!))!;
    customer.auth_user_id = 'auth-carol';
    await expect(createDownloadUrl(deps, { orderId: order.id, assetId: asset.id }, 'auth-carol', 'ip')).resolves.toHaveProperty('url');
  });

  it('wrong token, other users, and foreign assets are refused', async () => {
    const { deps, repo, order, token } = await purchased();
    await expect(describeDownloads(deps, { orderId: order.id, token: 'x'.repeat(43) }, null)).rejects.toMatchObject({ status: 404 });
    await expect(describeDownloads(deps, { orderId: order.id }, 'auth-mallory')).rejects.toMatchObject({ status: 404 });
    const other = addProduct(repo);
    const foreign = await repo.insertAsset({ product_id: other.id, asset_type: 'deliverable', storage_key: 'products/o/deliverable/o.zip', file_name: 'o.zip', mime_type: 'application/zip', file_size: 1, verified: true });
    // valid token for THIS order, but the asset belongs to another product
    await expect(createDownloadUrl(deps, { orderId: order.id, token, assetId: foreign.id }, null, 'ip')).rejects.toMatchObject({ status: 404 });
  });

  it('enforces download limits and expiry', async () => {
    const limited = await purchased({ max_downloads: 2 });
    const req = { orderId: limited.order.id, token: limited.token, assetId: limited.asset.id };
    await createDownloadUrl(limited.deps, req, null, 'ip');
    await createDownloadUrl(limited.deps, req, null, 'ip');
    await expect(createDownloadUrl(limited.deps, req, null, 'ip')).rejects.toMatchObject({ code: 'download_limit' });

    const expiring = await purchased({ access_days: 1 });
    expiring.deps.now = () => new Date(Date.now() + 2 * 86_400_000);
    await expect(describeDownloads(expiring.deps, { orderId: expiring.order.id, token: expiring.token }, null)).rejects.toMatchObject({ code: 'expired' });
  });

  it('resending rotates the token so the old link stops working', async () => {
    const { deps, mailer, order, token } = await purchased();
    await resendDownloadEmail(deps, 'cs_test_paid_1', 'ip');
    const fresh = tokenFromEmail(mailer.sent[1].text);
    await expect(describeDownloads(deps, { orderId: order.id, token }, null)).rejects.toMatchObject({ status: 404 });
    await expect(describeDownloads(deps, { orderId: order.id, token: fresh }, null)).resolves.toBeTruthy();
  });
});

describe('16. refunds and disputes', () => {
  it('a full refund marks the order refunded, revokes access and reverses attribution', async () => {
    const { deps, repo, order, token } = await purchased();
    await processStripeEvent(deps, stripeEvent('evt_ref', 'charge.refunded', { payment_intent: 'pi_123', amount: 4900, amount_refunded: 4900, refunded: true }));
    const o = (await repo.getOrder(order.id))!;
    expect(o.payment_status).toBe('refunded');
    expect(o.fulfillment_status).toBe('revoked');
    expect(o.refunded_amount_cents).toBe(4900);
    expect((await repo.getEntitlementByOrder(order.id))!.status).toBe('revoked');
    expect((await repo.getAttributionByOrder(order.id))!.attribution_status).toBe('reversed');
    await expect(describeDownloads(deps, { orderId: order.id, token }, null)).rejects.toMatchObject({ status: 410 });
  });

  it('a partial refund keeps access but records the refunded amount', async () => {
    const { deps, repo, order } = await purchased();
    await processStripeEvent(deps, stripeEvent('evt_pref', 'charge.refunded', { payment_intent: 'pi_123', amount: 4900, amount_refunded: 1000, refunded: false }));
    const o = (await repo.getOrder(order.id))!;
    expect(o.payment_status).toBe('partially_refunded');
    expect((await repo.getEntitlementByOrder(order.id))!.status).toBe('active');
  });

  it('a dispute suspends access; a won dispute restores it', async () => {
    const { deps, repo, order } = await purchased();
    await processStripeEvent(deps, stripeEvent('evt_d1', 'charge.dispute.created', { payment_intent: 'pi_123', status: 'needs_response', amount: 4900 }));
    expect((await repo.getEntitlementByOrder(order.id))!.status).toBe('suspended');
    await processStripeEvent(deps, stripeEvent('evt_d2', 'charge.dispute.closed', { payment_intent: 'pi_123', status: 'won', amount: 4900 }));
    expect((await repo.getEntitlementByOrder(order.id))!.status).toBe('active');
  });
});

describe('17. commission reconciliation', () => {
  it('Rewardful webhooks confirm attribution and cache commissions against the right affiliate and order', async () => {
    const ctx = await purchased();
    const { user, affiliate } = addAffiliateUser(ctx.repo);
    await onboardAffiliate(ctx.deps, user);
    const rwId = ctx.repo.affiliates.get(affiliate.id)!.rewardful_affiliate_id!;
    const referralId = ctx.order.rewardful_referral_id!;

    await processRewardfulEvent(ctx.deps, { event: { id: 'rw_evt_1', type: 'referral.converted' }, object: { id: referralId, affiliate: { id: rwId } } });
    expect((await ctx.repo.getAttributionByOrder(ctx.order.id))).toMatchObject({ affiliate_id: affiliate.id, attribution_status: 'confirmed' });

    const commission = { id: 'com_1', amount: 1960, currency: 'USD', state: 'pending', sale: { id: 'sale_1', affiliate: { id: rwId }, referral: { id: referralId } } };
    await processRewardfulEvent(ctx.deps, { event: { id: 'rw_evt_2', type: 'commission.created' }, object: commission });
    const snap = ctx.repo.commissions.get('com_1')!;
    expect(snap).toMatchObject({ affiliate_id: affiliate.id, order_id: ctx.order.id, amount_cents: 1960, currency: 'usd', status: 'pending' });

    await processRewardfulEvent(ctx.deps, { event: { id: 'rw_evt_3', type: 'commission.updated' }, object: { ...commission, state: 'due', due_at: '2027-01-01T00:00:00Z' } });
    expect(ctx.repo.commissions.get('com_1')!.status).toBe('approved');

    await processRewardfulEvent(ctx.deps, { event: { id: 'rw_evt_4', type: 'commission.voided' }, object: { ...commission, state: 'voided', voided_at: '2027-01-02T00:00:00Z' } });
    expect(ctx.repo.commissions.get('com_1')!.status).toBe('reversed');

    // duplicate Rewardful delivery is a no-op
    expect(await processRewardfulEvent(ctx.deps, { event: { id: 'rw_evt_4', type: 'commission.voided' }, object: commission })).toBe('duplicate');
  });

  it('scheduled sync marks commissions in a processing payout as scheduled and records sync state', async () => {
    const ctx = makeDeps();
    ctx.rewardful.commissions = [{ id: 'com_9', amount: 500, currency: 'usd', state: 'due', sale: null }];
    ctx.rewardful.payouts = [{ id: 'po_1', state: 'processing', commissions: [{ id: 'com_9', amount: 500, currency: 'usd', state: 'due' }] }];
    await syncAllCommissions(ctx.deps);
    expect(ctx.repo.commissions.get('com_9')).toMatchObject({ status: 'scheduled', provider_payout_id: 'po_1', paid_at: null });
    expect(ctx.repo.syncState.get('rewardful_commissions')?.status).toBe('ok');
  });

  it('verifies Rewardful webhook signatures (HMAC-SHA256 hex)', async () => {
    const body = JSON.stringify({ event: { id: 'e', type: 'commission.created' } });
    const sig = createHmac('sha256', 'whsec').update(body).digest('hex');
    expect(await verifyRewardfulSignature(body, sig, 'whsec')).toBe(true);
    expect(await verifyRewardfulSignature(body, sig, 'other')).toBe(false);
    expect(await verifyRewardfulSignature(body + ' ', sig, 'whsec')).toBe(false);
    expect(await verifyRewardfulSignature(body, null, 'whsec')).toBe(false);
  });
});

describe('18. payouts are never falsely marked paid', () => {
  it('only maps to "paid" when the provider reports state paid WITH paid_at', () => {
    expect(mapCommissionStatus({ state: 'due' })).toBe('approved');
    expect(mapCommissionStatus({ state: 'due', payout_state: 'processing' })).toBe('scheduled');
    expect(mapCommissionStatus({ state: 'paid' })).toBe('scheduled');
    expect(mapCommissionStatus({ state: 'paid', paid_at: '2027-01-05T00:00:00Z' })).toBe('paid');
    expect(mapCommissionStatus({ state: 'voided' })).toBe('reversed');
    expect(mapCommissionStatus({ state: 'pending' })).toBe('pending');
  });

  it('a "processing" payout never stores a paid commission', async () => {
    const ctx = makeDeps();
    await processRewardfulEvent(ctx.deps, {
      event: { id: 'p1', type: 'payout.updated' },
      object: { id: 'po_2', state: 'processing', commissions: [{ id: 'com_x', amount: 100, currency: 'usd', state: 'due' }] },
    });
    expect(ctx.repo.commissions.get('com_x')!.status).toBe('scheduled');
    await processRewardfulEvent(ctx.deps, {
      event: { id: 'p2', type: 'commission.paid' },
      object: { id: 'com_x', amount: 100, currency: 'usd', state: 'paid', paid_at: '2027-02-01T00:00:00Z' },
    });
    expect(ctx.repo.commissions.get('com_x')!.status).toBe('paid');
  });
});

describe('19. failed third-party API calls', () => {
  it('Rewardful client retries 429/5xx then surfaces a ProviderError', async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls++;
      return new Response(JSON.stringify({ error: 'down' }), { status: 503 });
    }) as unknown as typeof fetch;
    const client = new RewardfulClient({ apiSecret: 'secret', fetchImpl, sleep: async () => {} });
    await expect(client.getCampaign('c1')).rejects.toBeInstanceOf(ProviderError);
    expect(calls).toBe(3);
  });

  it('Rewardful client succeeds after a transient 429 and sends Basic auth', async () => {
    const seen: string[] = [];
    let n = 0;
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      seen.push((init.headers as Record<string, string>).Authorization);
      return ++n === 1 ? new Response('{}', { status: 429 }) : new Response(JSON.stringify({ id: 'c1', name: 'C' }), { status: 200 });
    }) as unknown as typeof fetch;
    const client = new RewardfulClient({ apiSecret: 'secret', fetchImpl, sleep: async () => {} });
    await expect(client.getCampaign('c1')).resolves.toMatchObject({ id: 'c1' });
    expect(seen[0]).toBe('Basic ' + Buffer.from('secret:').toString('base64'));
  });

  it('a failing step makes the Stripe webhook fail (so Stripe retries) and the retry completes once', async () => {
    const { deps, repo, mailer } = makeDeps();
    const p = addProduct(repo);
    const original = repo.createEntitlement.bind(repo);
    repo.createEntitlement = async () => {
      throw new Error('db unavailable');
    };
    await expect(processStripeEvent(deps, stripeEvent('evt_f', 'checkout.session.completed', paidSession(p.id)))).rejects.toThrow('db unavailable');
    expect(repo.webhookEvents.get('stripe:evt_f')!.status).toBe('failed');

    repo.createEntitlement = original;
    expect(await processStripeEvent(deps, stripeEvent('evt_f', 'checkout.session.completed', paidSession(p.id)))).toBe('processed');
    expect(repo.orders.size).toBe(1);
    expect(repo.entitlements.size).toBe(1);
    // Exactly one purchase email to the customer; the failed attempt also alerted the admins once.
    expect(mailer.sent.filter((m) => m.to === 'buyer@example.com')).toHaveLength(1);
    expect(mailer.sent.filter((m) => m.to === 'ops@nexusluma.test')).toHaveLength(1);
    expect(repo.alerts.get('webhook:stripe:checkout.session.completed')?.severity).toBe('critical');
  });

  it('an email outage does not block fulfilment', async () => {
    const { deps, repo, mailer } = makeDeps();
    const p = addProduct(repo);
    mailer.fail = true;
    await processStripeEvent(deps, stripeEvent('evt_m', 'checkout.session.completed', paidSession(p.id)));
    expect([...repo.orders.values()][0].fulfillment_status).toBe('fulfilled');
  });
});

describe('17b. reconciliation keeps links when payout payloads omit the sale', () => {
  it('does not drop affiliate/order linkage on a later payout update', async () => {
    const ctx = await purchased();
    const { user, affiliate } = addAffiliateUser(ctx.repo);
    await onboardAffiliate(ctx.deps, user);
    const rwId = ctx.repo.affiliates.get(affiliate.id)!.rewardful_affiliate_id!;
    const sale = { id: 's1', affiliate: { id: rwId }, referral: { id: ctx.order.rewardful_referral_id! } };
    await processRewardfulEvent(ctx.deps, { event: { id: 'a', type: 'commission.created' }, object: { id: 'com_k', amount: 900, currency: 'usd', state: 'due', sale } });
    await processRewardfulEvent(ctx.deps, { event: { id: 'b', type: 'payout.updated' }, object: { id: 'po_k', state: 'processing', commissions: [{ id: 'com_k', amount: 900, currency: 'usd', state: 'due' }] } });
    expect(ctx.repo.commissions.get('com_k')).toMatchObject({ affiliate_id: affiliate.id, order_id: ctx.order.id, product_id: ctx.product.id, status: 'scheduled' });
  });
});
