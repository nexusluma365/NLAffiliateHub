// Phase 3: live commission visibility, notifications/emails, admin approval, health monitor,
// integration setup center and existing-R2 registration. All provider calls are FAKES
// (tests/helpers.ts) that follow the documented APIs — these are not live-provider tests.
import { describe, expect, it } from 'vitest';
import { onboardAffiliate, setAffiliateStatus } from '../server/services/affiliates';
import { createCheckoutSession } from '../server/services/checkout';
import { syncAllCommissions } from '../server/services/commissions';
import { createDownloadUrl } from '../server/services/downloads';
import { evaluateHealth, runHealthCheck } from '../server/services/health';
import { configurationStatus, testIntegration } from '../server/services/integrations';
import { processRewardfulEvent } from '../server/services/rewardfulWebhook';
import { processStripeEvent } from '../server/services/stripeWebhook';
import { registerExistingAsset } from '../server/services/uploads';
import { generateAccessToken } from '../server/services/tokens';
import { addAffiliateUser, addProduct, makeDeps, paidSession, stripeEvent } from './helpers';

const REFERRAL = '7f0a9b3c-1d2e-4f50-8a6b-9c0d1e2f3a4b';

async function readyAffiliate(email = 'alice@example.com') {
  const ctx = makeDeps();
  const product = addProduct(ctx.repo, { price_cents: 9700, commission_value: 5000, commission_display: '50%' });
  const { user, affiliate, profile } = addAffiliateUser(ctx.repo, email);
  await onboardAffiliate(ctx.deps, user, product.id);
  const rwId = ctx.repo.affiliates.get(affiliate.id)!.rewardful_affiliate_id!;
  ctx.mailer.sent.length = 0;
  return { ...ctx, product, affiliate, profile, user, rwId };
}

const commission = (id: string, rwId: string, patch: Record<string, unknown> = {}) => ({
  id, amount: 4850, currency: 'usd', state: 'pending', created_at: new Date().toISOString(),
  sale: { id: `sale_${id}`, affiliate: { id: rwId }, referral: { id: REFERRAL } }, ...patch,
});

describe('7. Instant commission visibility', () => {
  it('checkout forwards Rewardful.affiliate.id only together with a referral', async () => {
    const { deps, repo, stripe } = makeDeps();
    const p = addProduct(repo);
    const rw = 'b533bfca-7c70-4dec-9691-e136a8d9a26c';
    await createCheckoutSession(deps, { slug: p.slug, referral: REFERRAL, affiliate: rw }, 'k1');
    await createCheckoutSession(deps, { slug: p.slug, affiliate: rw }, 'k1');
    expect(stripe.sessions[0].metadata).toMatchObject({ rewardful_referral: REFERRAL, rewardful_affiliate: rw });
    expect(stripe.sessions[1].metadata?.rewardful_affiliate).toBeUndefined();
  });

  it('a paid sale immediately shows "Sale detected — commission verification pending" to the referring affiliate', async () => {
    const { deps, repo, product, affiliate, rwId, mailer } = await readyAffiliate();
    await processStripeEvent(deps, stripeEvent('evt_1', 'checkout.session.completed',
      paidSession(product.id, { client_reference_id: REFERRAL, amount_total: 9700, metadata: { product_id: product.id, rewardful_referral: REFERRAL, rewardful_affiliate: rwId } })));
    const order = [...repo.orders.values()][0];
    expect(repo.attributions.get(order.id)).toMatchObject({
      affiliate_id: affiliate.id, attribution_status: 'submitted', attribution_source: 'checkout_candidate', sale_amount_cents: 9700,
    });
    const n = repo.notifications.find((x) => x.kind === 'sale_detected')!;
    expect(n.title).toBe('Sale detected — commission verification pending');
    expect(n.affiliate_id).toBe(affiliate.id);
    // No commission is invented: nothing in commission_snapshots until Rewardful reports one.
    expect(repo.commissions.size).toBe(0);
    // Only the customer purchase email; the affiliate is emailed once the commission is confirmed.
    expect(mailer.sent.map((m) => m.to)).toEqual(['buyer@example.com']);
  });

  it("Rewardful's confirmation is authoritative and replaces a wrong checkout candidate", async () => {
    const { deps, repo, product, rwId } = await readyAffiliate();
    const other = addAffiliateUser(repo, 'bob@example.com', { status: 'active', rewardful_affiliate_id: 'rw-bob', rewardful_link_token: 'bob' });
    await processStripeEvent(deps, stripeEvent('evt_2', 'checkout.session.completed',
      paidSession(product.id, { client_reference_id: REFERRAL, metadata: { product_id: product.id, rewardful_affiliate: rwId } })));
    await processRewardfulEvent(deps, { event: { id: 'r1', type: 'referral.converted' }, object: { id: REFERRAL, affiliate: { id: 'rw-bob' } } });
    const attr = [...repo.attributions.values()][0];
    expect(attr).toMatchObject({ affiliate_id: other.affiliate.id, attribution_status: 'confirmed', attribution_source: 'rewardful' });
    expect(attr.confirmed_at).toBeTruthy();
    expect(attr.sale_amount_cents).toBe(4900);
  });

  it('matches each Rewardful commission to the exact product order when a referral buys multiple products', async () => {
    const { deps, repo, product, rwId } = await readyAffiliate();
    const secondProduct = addProduct(repo, {
      name: 'Second Product',
      slug: 'second-product',
      price_cents: 12900,
      commission_value: 5000,
      commission_display: '50%',
      sales_page_url: 'https://app.nexusluma.test/offer/second-product',
    });
    const firstSession = paidSession(product.id, {
      id: 'cs_test_first_product',
      customer: 'cus_first_product',
      payment_intent: 'pi_first_product',
      amount_total: 9700,
      client_reference_id: REFERRAL,
    });
    const secondSession = paidSession(secondProduct.id, {
      id: 'cs_test_second_product',
      customer: 'cus_second_product',
      payment_intent: 'pi_second_product',
      amount_total: 12900,
      client_reference_id: REFERRAL,
    });
    await processStripeEvent(deps, stripeEvent('evt_first_product', 'checkout.session.completed', firstSession));
    await processStripeEvent(deps, stripeEvent('evt_second_product', 'checkout.session.completed', secondSession));
    const firstOrder = await repo.getOrderBySession(firstSession.id);
    const secondOrder = await repo.getOrderBySession(secondSession.id);
    expect(firstOrder?.stripe_customer_id).toBe('cus_first_product');
    expect(secondOrder?.stripe_customer_id).toBe('cus_second_product');

    const commissionEvent = (eventId: string, commissionId: string, stripeCustomerId?: string) =>
      processRewardfulEvent(deps, {
        event: { id: eventId, type: 'commission.created' },
        object: {
          ...commission(commissionId, rwId, { amount: commissionId === 'com_second' ? 6450 : 4850 }),
          sale: {
            id: `sale_${commissionId}`,
            affiliate: { id: rwId },
            referral: { id: REFERRAL, ...(stripeCustomerId ? { stripe_customer_id: stripeCustomerId } : {}) },
          },
        },
      });

    await commissionEvent('rw_first_product', 'com_first', 'cus_first_product');
    await commissionEvent('rw_second_product', 'com_second', 'cus_second_product');
    await commissionEvent('rw_ambiguous_product', 'com_ambiguous');

    expect(repo.commissions.get('com_first')).toMatchObject({ order_id: firstOrder!.id, product_id: product.id, amount_cents: 4850 });
    expect(repo.commissions.get('com_second')).toMatchObject({ order_id: secondOrder!.id, product_id: secondProduct.id, amount_cents: 6450 });
    expect(repo.commissions.get('com_ambiguous')).toMatchObject({ order_id: null, product_id: null });
  });

  it('commission lifecycle notifies and emails exactly once per status, including duplicate webhooks', async () => {
    const { deps, repo, product, rwId, mailer } = await readyAffiliate();
    await processStripeEvent(deps, stripeEvent('evt_3', 'checkout.session.completed', paidSession(product.id, { client_reference_id: REFERRAL })));
    const send = (eid: string, type: string, patch: Record<string, unknown>) =>
      processRewardfulEvent(deps, { event: { id: eid, type }, object: commission('com_1', rwId, patch) });

    await send('w1', 'commission.created', {});
    await send('w1', 'commission.created', {}); // duplicate delivery
    await send('w1b', 'commission.updated', {}); // same status, new event id
    expect(repo.notifications.filter((n) => n.kind === 'commission_earned')).toHaveLength(1);
    expect(repo.notifications.find((n) => n.kind === 'commission_earned')!.title).toBe('Commission earned — pending approval');
    expect(mailer.sent.filter((m) => m.subject.includes('You earned a $48.50 commission'))).toHaveLength(1);
    expect(repo.commissions.get('com_1')).toMatchObject({ amount_cents: 4850, currency: 'usd', status: 'pending', product_id: product.id });

    await send('w2', 'commission.updated', { state: 'due' });
    expect(repo.notifications.filter((n) => n.kind === 'commission_approved')).toHaveLength(1);
    await send('w3', 'commission.paid', { state: 'paid', paid_at: '2027-01-15T00:00:00Z' });
    await send('w3b', 'commission.paid', { state: 'paid', paid_at: '2027-01-15T00:00:00Z' });
    expect(repo.notifications.filter((n) => n.kind === 'commission_paid')).toHaveLength(1);
    expect(mailer.sent.filter((m) => m.subject.startsWith('Payout confirmed'))).toHaveLength(1);
  });

  it('a voided commission notifies the affiliate of the reversal', async () => {
    const { deps, repo, product, rwId, mailer } = await readyAffiliate();
    await processStripeEvent(deps, stripeEvent('evt_4', 'checkout.session.completed', paidSession(product.id, { client_reference_id: REFERRAL })));
    await processRewardfulEvent(deps, { event: { id: 'v1', type: 'commission.created' }, object: commission('com_v', rwId) });
    await processRewardfulEvent(deps, { event: { id: 'v2', type: 'commission.voided' }, object: commission('com_v', rwId, { state: 'voided', voided_at: '2027-01-02T00:00:00Z' }) });
    expect(repo.commissions.get('com_v')!.status).toBe('reversed');
    expect(repo.notifications.filter((n) => n.kind === 'commission_reversed')).toHaveLength(1);
    expect(mailer.sent.some((m) => m.subject.includes('was reversed'))).toBe(true);
  });

  it('the first reconciliation does not announce historic commissions', async () => {
    const { deps, repo, rewardful, rwId, mailer } = await readyAffiliate();
    rewardful.commissions.push(commission('com_old', rwId, { state: 'paid', paid_at: '2026-01-01T00:00:00Z', created_at: '2025-12-01T00:00:00Z' }) as never);
    await syncAllCommissions(deps);
    expect(repo.commissions.get('com_old')!.status).toBe('paid');
    expect(repo.notifications.filter((n) => n.kind.startsWith('commission'))).toHaveLength(0);
    expect(mailer.sent).toHaveLength(0);
  });

  it('respects the email opt-out for commission emails but still records the notification', async () => {
    const { deps, repo, product, profile, rwId, mailer } = await readyAffiliate();
    repo.profiles.get(profile.id)!.email_notifications = false;
    await processStripeEvent(deps, stripeEvent('evt_5', 'checkout.session.completed', paidSession(product.id, { client_reference_id: REFERRAL })));
    await processRewardfulEvent(deps, { event: { id: 'o1', type: 'commission.created' }, object: commission('com_o', rwId) });
    expect(repo.notifications.some((n) => n.kind === 'commission_earned')).toBe(true);
    expect(mailer.sent.filter((m) => m.to === 'alice@example.com')).toHaveLength(0);
  });
});

describe('14. Customer refund email', () => {
  it('is sent once per refunded amount and states whether access continues', async () => {
    const { deps, repo, mailer } = makeDeps();
    const p = addProduct(repo);
    await processStripeEvent(deps, stripeEvent('evt_p', 'checkout.session.completed', paidSession(p.id)));
    const charge = { id: 'ch_1', payment_intent: 'pi_123', amount: 4900, amount_refunded: 1000, refunded: false, currency: 'usd' };
    await processStripeEvent(deps, stripeEvent('evt_r1', 'charge.refunded', charge));
    await processStripeEvent(deps, stripeEvent('evt_r1b', 'charge.refunded', charge)); // same amount again
    await processStripeEvent(deps, stripeEvent('evt_r2', 'charge.refunded', { ...charge, amount_refunded: 4900, refunded: true }));
    const refunds = mailer.sent.filter((m) => m.subject.startsWith('Refund processed'));
    expect(refunds).toHaveLength(2);
    expect(refunds[0].text).toContain('access to the download continues');
    expect(refunds[1].text).toContain('access to the download has ended');
  });
});

describe('5. Admin approval (server-side)', () => {
  it('approving a pending affiliate provisions Rewardful, issues links for products chosen while pending, and emails them', async () => {
    const { deps, repo, mailer } = makeDeps({ autoApproveAffiliates: false });
    const p = addProduct(repo);
    const { user, affiliate } = addAffiliateUser(repo);
    expect((await onboardAffiliate(deps, user, p.id)).status).toBe('pending_approval');
    expect(mailer.sent.some((m) => m.subject.includes('received your'))).toBe(true);

    const res = await setAffiliateStatus(deps, 'admin-auth-id', affiliate.id, 'approve');
    expect(res).toEqual({ status: 'active', provisioning: 'ok' });
    const enrollment = await repo.getEnrollment(affiliate.id, p.id);
    expect(enrollment?.enrollment_status).toBe('active');
    expect(enrollment?.referral_url).toMatch(/\?via=/);
    expect(mailer.sent.some((m) => m.subject.includes('is approved'))).toBe(true);
    expect(repo.auditLog.some((a) => a.action === 'affiliate.approve')).toBe(true);
  });

  it('only pending applications can be rejected, and a Rewardful outage leaves a retryable state', async () => {
    const { deps, repo, rewardful } = makeDeps({ autoApproveAffiliates: false });
    const { affiliate } = addAffiliateUser(repo);
    rewardful.fail = new Error('rewardful down');
    expect(await setAffiliateStatus(deps, 'a', affiliate.id, 'approve')).toEqual({ status: 'active', provisioning: 'failed' });
    expect(repo.affiliates.get(affiliate.id)!.provisioning_status).toBe('failed');
    expect(repo.alerts.get('provisioning:rewardful')?.status).toBe('open');
    await expect(setAffiliateStatus(deps, 'a', affiliate.id, 'reject')).rejects.toThrow('Only pending');
  });
});

describe('18. Marketplace health monitor', () => {
  it('raises actionable alerts, emails admins once for new critical ones, and resolves them when fixed', async () => {
    const { deps, repo, mailer } = makeDeps();
    const p = addProduct(repo, { name: 'No File Product' }); // published, no deliverable, no license
    let r = await runHealthCheck(deps);
    expect(repo.alerts.get(`product:${p.id}:file`)).toMatchObject({ severity: 'critical', status: 'open', product_id: p.id });
    expect(repo.alerts.get(`product:${p.id}:license`)?.severity).toBe('warning');
    expect(repo.alerts.get('sync:stale')?.status).toBe('open'); // no sync has run yet
    const firstEmails = mailer.sent.length;
    expect(firstEmails).toBeGreaterThan(0);

    await runHealthCheck(deps); // same problems: occurrences grow, no new emails
    expect(mailer.sent.length).toBe(firstEmails);
    expect(repo.alerts.get(`product:${p.id}:file`)!.occurrences).toBe(2);

    repo.assets.set('a1', { id: 'a1', product_id: p.id, asset_type: 'deliverable', storage_key: 'k', file_name: 'f.zip', mime_type: 'application/zip', file_size: 10, verified: true });
    await repo.setSyncState('rewardful_commissions', 'ok');
    r = await runHealthCheck(deps);
    expect(r.resolved).toBeGreaterThanOrEqual(2);
    expect(repo.alerts.get(`product:${p.id}:file`)!.status).toBe('resolved');
    expect(repo.alerts.get('sync:stale')!.status).toBe('resolved');
  });

  it('detects failed webhooks, paid-but-unfulfilled orders, stale attributions and unreconciled commissions', () => {
    const now = new Date('2026-12-09T12:00:00Z');
    const old = '2026-12-07T00:00:00Z';
    const alerts = evaluateHealth({
      failedWebhooks: [{ provider: 'stripe', external_event_id: 'evt', event_type: 'charge.refunded', attempts: 3, last_error: 'boom', received_at: old }],
      staleAttributions: [{ order_id: 'o1', product_id: 'p1', attribution_status: 'submitted', created_at: old }],
      paidUnfulfilled: [{ id: 'o2', product_id: 'p1', fulfillment_status: 'pending', created_at: old }],
      unmatchedCommissions: [{ provider_commission_id: 'c1', affiliate_id: null, order_id: null, product_id: null, status: 'pending' }],
      syncStates: [{ key: 'rewardful_commissions', last_synced_at: '2026-12-09T11:30:00Z', last_status: 'ok', last_error: null }],
      publishedProducts: [],
    }, now);
    expect(alerts.map((a) => a.dedupe_key).sort()).toEqual(['attribution:o1', 'commission:c1', 'fulfillment:o2', 'webhook:stripe:charge.refunded']);
    expect(alerts.every((a) => a.recommended_action.length > 10)).toBe(true);
    // No customer PII in alert text.
    expect(JSON.stringify(alerts)).not.toMatch(/@/);
  });

  it('a failing R2 presign raises a critical fulfillment alert', async () => {
    const { deps, repo, storage } = makeDeps();
    const p = addProduct(repo);
    await processStripeEvent(deps, stripeEvent('evt_d', 'checkout.session.completed', paidSession(p.id)));
    const order = [...repo.orders.values()][0];
    const asset = await repo.insertAsset({ product_id: p.id, asset_type: 'deliverable', storage_key: 'products/x/deliverable/f.zip', file_name: 'f.zip', mime_type: 'application/zip', file_size: 10, verified: true });
    const { token, hash } = generateAccessToken();
    const ent = (await repo.getEntitlementByOrder(order.id))!;
    ent.access_token_hash = hash;
    storage.presignGet = async () => { throw new Error('r2 auth error'); };
    await expect(createDownloadUrl(deps, { orderId: order.id, token, assetId: asset.id }, null, 'k')).rejects.toThrow('r2 auth error');
    expect(repo.alerts.get(`download:${asset.id}`)).toMatchObject({ severity: 'critical', order_id: order.id });
  });

  it('a failing reconciliation raises a critical alert that the next successful sync resolves', async () => {
    const { deps, repo, rewardful } = makeDeps();
    rewardful.fail = new Error('rewardful 500');
    await expect(syncAllCommissions(deps)).rejects.toThrow();
    expect(repo.alerts.get('sync:rewardful_commissions')?.status).toBe('open');
    rewardful.fail = null;
    await syncAllCommissions(deps);
    expect(repo.alerts.get('sync:rewardful_commissions')?.status).toBe('resolved');
  });
});

describe('17. Integration setup center', () => {
  const full = {
    SUPABASE_URL: 'https://abc.supabase.co', SUPABASE_ANON_KEY: 'anon-key-xxxxxxxxxxxxxxxx', SUPABASE_SERVICE_ROLE_KEY: 'service-secret-xxxxxxxxxxxx',
    VITE_SUPABASE_URL: 'https://abc.supabase.co', VITE_SUPABASE_ANON_KEY: 'anon-key-xxxxxxxxxxxxxxxx',
    STRIPE_SECRET_KEY: 'sk_test_abcdef', STRIPE_WEBHOOK_SECRET: 'whsec_abcdef',
    REWARDFUL_API_SECRET: 'rw-secret-123456', REWARDFUL_WEBHOOK_SECRET: 'rw-hook-123456', REWARDFUL_TRACKED_HOSTS: 'shop.nexusluma.com', VITE_REWARDFUL_API_KEY: 'pubkey',
    RESEND_API_KEY: 're_secret_123456', EMAIL_FROM: 'Nexus Luma <orders@mail.nexusluma.com>', SUPPORT_EMAIL: 'support@nexusluma.com',
    APP_BASE_URL: 'https://shop.nexusluma.com',
  };

  it('reports missing and malformed variables by NAME only, never their values', () => {
    const status = configurationStatus({ ...full, STRIPE_WEBHOOK_SECRET: 'oops-not-whsec', R2_ACCOUNT_ID: undefined });
    const stripe = status.find((s) => s.id === 'stripe')!;
    expect(stripe.configuration).toBe('incomplete');
    expect(stripe.invalid).toEqual([{ name: 'STRIPE_WEBHOOK_SECRET', reason: 'must start with whsec_' }]);
    expect(stripe.notes).toContain('Stripe TEST mode key');
    expect(status.find((s) => s.id === 'r2')!.missing).toContain('R2_ACCOUNT_ID');
    expect(status.find((s) => s.id === 'supabase')!.configuration).toBe('complete');
    const serialized = JSON.stringify(status);
    for (const secret of ['service-secret-xxxxxxxxxxxx', 'sk_test_abcdef', 'rw-secret-123456', 're_secret_123456']) expect(serialized).not.toContain(secret);
  });

  it('flags an APP_BASE_URL host that Rewardful does not track', () => {
    const rw = configurationStatus({ ...full, REWARDFUL_TRACKED_HOSTS: 'other.example.com' }).find((s) => s.id === 'rewardful')!;
    expect(rw.notes.join(' ')).toContain('not in REWARDFUL_TRACKED_HOSTS');
  });

  it('connection tests: missing config, Rewardful campaigns, Resend domain status and restricted keys', async () => {
    expect((await testIntegration('r2', full)).ok).toBe(false);
    const rwFetch = (async () => new Response(JSON.stringify({ data: [{ id: 'camp1', name: 'Main' }] }), { status: 200 })) as unknown as typeof fetch;
    const rw = await testIntegration('rewardful', { ...full, REWARDFUL_DEFAULT_CAMPAIGN_ID: 'nope' }, rwFetch);
    expect(rw).toMatchObject({ ok: true });
    expect(rw.warnings).toContain('REWARDFUL_DEFAULT_CAMPAIGN_ID does not match any campaign.');

    const domains = (status: string) => (async () => new Response(JSON.stringify({ data: [{ name: 'mail.nexusluma.com', status }] }), { status: 200 })) as unknown as typeof fetch;
    expect((await testIntegration('resend', full, domains('verified'))).ok).toBe(true);
    expect((await testIntegration('resend', full, domains('pending'))).detail).toContain('finish DNS verification');
    const restricted = (async () => new Response(JSON.stringify({ name: 'restricted_api_key' }), { status: 401 })) as unknown as typeof fetch;
    expect((await testIntegration('resend', full, restricted)).ok).toBe(true);
    const denied = (async () => new Response('{}', { status: 401 })) as unknown as typeof fetch;
    expect((await testIntegration('resend', full, denied)).ok).toBe(false);
  });
});

describe('13. Registering existing R2 objects', () => {
  it('registers a private-bucket file after a HEAD check, inferring the type from the extension', async () => {
    const { deps, repo, storage } = makeDeps();
    const p = addProduct(repo);
    storage.objects.set('private:legacy/course-v2.zip', { size: 5_000_000, contentType: 'application/octet-stream' });
    const { asset } = await registerExistingAsset(deps, 'admin', { productId: p.id, assetType: 'deliverable', storageKey: 'legacy/course-v2.zip' });
    expect(asset).toMatchObject({ mime_type: 'application/zip', file_size: 5_000_000, verified: true, file_name: 'course-v2.zip' });
    await expect(registerExistingAsset(deps, 'admin', { productId: p.id, assetType: 'deliverable', storageKey: 'legacy/course-v2.zip' })).rejects.toThrow('already registered');
  });

  it('refuses paid files that are not in the private bucket, and unsafe keys', async () => {
    const { deps, repo, storage } = makeDeps();
    const p = addProduct(repo);
    storage.objects.set('public:files/course.zip', { size: 10, contentType: 'application/zip' });
    await expect(registerExistingAsset(deps, 'admin', { productId: p.id, assetType: 'deliverable', storageKey: 'files/course.zip' })).rejects.toThrow('private bucket');
    await expect(registerExistingAsset(deps, 'admin', { productId: p.id, assetType: 'deliverable', storageKey: '../secrets.zip' })).rejects.toThrow('not allowed');
  });
});
