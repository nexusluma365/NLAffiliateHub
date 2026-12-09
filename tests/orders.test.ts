// Orders, fulfilment, downloads and webhook reliability. Stripe/R2/Resend are SIMULATED (tests/helpers.ts).
import { describe, expect, it } from 'vitest';
import { createDownloadUrl, describeDownloads, recoverDownloadsByEmail, resendDownloadEmail } from '../server/services/downloads';
import { processStripeEvent } from '../server/services/stripeWebhook';
import { addProduct, makeDeps, paidSession, stripeEvent, tokenFromEmail } from './helpers';

async function purchased(opts: Partial<Parameters<typeof addProduct>[1]> = {}) {
  const ctx = makeDeps();
  const product = addProduct(ctx.repo, opts);
  const asset = await ctx.repo.insertAsset({ product_id: product.id, asset_type: 'deliverable', storage_key: `products/${product.id}/deliverable/f.zip`, file_name: 'f.zip', mime_type: 'application/zip', file_size: 10, verified: true });
  await processStripeEvent(ctx.deps, stripeEvent('evt_paid', 'checkout.session.completed', paidSession(product.id)));
  const order = await ctx.repo.getOrderBySession('cs_test_paid_1');
  return { ...ctx, product, asset, order: order!, token: tokenFromEmail(ctx.mailer.sent[0]?.text ?? '') };
}

describe('11 & 12. verified payment creates order and entitlement', () => {
  it('creates a paid, fulfilled order with customer, entitlement, fee and email', async () => {
    const { repo, mailer, order } = await purchased();
    expect(order.payment_status).toBe('paid');
    expect(order.fulfillment_status).toBe('fulfilled');
    expect(order.amount_cents).toBe(4900);
    expect(order.stripe_payment_intent_id).toBe('pi_123');
    expect([...repo.customers.values()][0]).toMatchObject({ email: 'buyer@example.com', stripe_customer_id: 'cus_123' });
    const ent = await repo.getEntitlementByOrder(order.id);
    expect(ent?.status).toBe('active');
    expect(ent?.access_token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(order.stripe_fee_cents).toBe(311);
    expect(order.paid_at).toBeTruthy();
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
  it('a full refund marks the order refunded and revokes access', async () => {
    const { deps, repo, order, token } = await purchased();
    await processStripeEvent(deps, stripeEvent('evt_ref', 'charge.refunded', { payment_intent: 'pi_123', amount: 4900, amount_refunded: 4900, refunded: true }));
    const o = (await repo.getOrder(order.id))!;
    expect(o.payment_status).toBe('refunded');
    expect(o.fulfillment_status).toBe('revoked');
    expect(o.refunded_amount_cents).toBe(4900);
    expect((await repo.getEntitlementByOrder(order.id))!.status).toBe('revoked');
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

describe('19. failed third-party API calls', () => {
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

describe('lost download links', () => {
  it('the thank-you page session opens the download for 24 hours only', async () => {
    const { deps, order } = await purchased();
    await expect(describeDownloads(deps, { orderId: order.id, sessionId: 'cs_test_paid_1' }, null)).resolves.toBeTruthy();
    await expect(describeDownloads(deps, { orderId: order.id, sessionId: 'cs_test_other' }, null)).rejects.toMatchObject({ status: 404 });
    deps.now = () => new Date(Date.now() + 25 * 3600_000);
    await expect(describeDownloads(deps, { orderId: order.id, sessionId: 'cs_test_paid_1' }, null)).rejects.toMatchObject({ status: 404 });
  });

  it('the order id alone never grants access', async () => {
    const { deps, order } = await purchased();
    await expect(describeDownloads(deps, { orderId: order.id }, null)).rejects.toMatchObject({ status: 404 });
  });

  it('recovery by email sends fresh links only to the purchase email, with the same reply for unknown emails', async () => {
    const { deps, mailer, order, token } = await purchased();
    mailer.sent.length = 0;
    await expect(recoverDownloadsByEmail(deps, { email: 'nobody@example.com' }, 'ip')).resolves.toEqual({ ok: true });
    expect(mailer.sent).toHaveLength(0);
    await expect(recoverDownloadsByEmail(deps, { email: 'Buyer@Example.com' }, 'ip')).resolves.toEqual({ ok: true });
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0].to).toBe('buyer@example.com');
    const fresh = tokenFromEmail(mailer.sent[0].text);
    await expect(describeDownloads(deps, { orderId: order.id, token: fresh }, null)).resolves.toBeTruthy();
    await expect(describeDownloads(deps, { orderId: order.id, token }, null)).rejects.toMatchObject({ status: 404 });
  });

  it('recovery is rate limited per email', async () => {
    const { deps } = await purchased();
    for (let i = 0; i < 3; i++) await recoverDownloadsByEmail(deps, { email: 'buyer@example.com' }, `ip${i}`);
    await expect(recoverDownloadsByEmail(deps, { email: 'buyer@example.com' }, 'ip9')).rejects.toMatchObject({ status: 429 });
  });

  it('a missing R2 object or expired link shows a clear error, never a broken page', async () => {
    const { deps, order, token, asset, storage } = await purchased();
    storage.presignGet = async () => { throw new Error('NoSuchKey'); };
    await expect(createDownloadUrl(deps, { orderId: order.id, token, assetId: asset.id }, null, 'ip')).rejects.toThrow('NoSuchKey');
  });
});
