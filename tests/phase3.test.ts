// Operations: customer refund emails, the health monitor, the integration setup center and
// registering existing R2 files. All providers are SIMULATED (tests/helpers.ts) — not live tests.
import { describe, expect, it } from 'vitest';
import { createDownloadUrl } from '../server/services/downloads';
import { evaluateHealth, runHealthCheck } from '../server/services/health';
import { configurationStatus, testIntegration } from '../server/services/integrations';
import { processStripeEvent } from '../server/services/stripeWebhook';
import { registerExistingAsset } from '../server/services/uploads';
import { generateAccessToken } from '../server/services/tokens';
import { addProduct, makeDeps, paidSession, stripeEvent } from './helpers';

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

describe('18. Marketplace health monitor', () => {
  it('raises actionable alerts, emails admins once for new critical ones, and resolves them when fixed', async () => {
    const { deps, repo, mailer } = makeDeps();
    const p = addProduct(repo, { name: 'No File Product' }); // published, no deliverable, no license
    let r = await runHealthCheck(deps);
    expect(repo.alerts.get(`product:${p.id}:file`)).toMatchObject({ severity: 'critical', status: 'open', product_id: p.id });
    expect(repo.alerts.get(`product:${p.id}:license`)?.severity).toBe('warning');
    expect(repo.alerts.get('jobs:stale')?.status).toBe('open'); // the hourly ledger job has not run yet
    const firstEmails = mailer.sent.length;
    expect(firstEmails).toBeGreaterThan(0);

    await runHealthCheck(deps); // same problems: occurrences grow, no new emails
    expect(mailer.sent.length).toBe(firstEmails);
    expect(repo.alerts.get(`product:${p.id}:file`)!.occurrences).toBe(2);

    repo.assets.set('a1', { id: 'a1', product_id: p.id, asset_type: 'deliverable', storage_key: 'k', file_name: 'f.zip', mime_type: 'application/zip', file_size: 10, verified: true });
    await repo.setSyncState('ledger_jobs', 'ok');
    r = await runHealthCheck(deps);
    expect(r.resolved).toBeGreaterThanOrEqual(2);
    expect(repo.alerts.get(`product:${p.id}:file`)!.status).toBe('resolved');
    expect(repo.alerts.get('jobs:stale')!.status).toBe('resolved');
  });

  it('detects failed webhooks, unfulfilled orders, stuck and failed payouts, and missing fee data', () => {
    const now = new Date('2026-12-09T12:00:00Z');
    const old = '2026-12-01T00:00:00Z';
    const alerts = evaluateHealth({
      failedWebhooks: [{ provider: 'stripe', external_event_id: 'evt', event_type: 'charge.refunded', attempts: 3, last_error: 'boom', received_at: old }],
      paidUnfulfilled: [{ id: 'o2', product_id: 'p1', fulfillment_status: 'pending', created_at: old }],
      stuckPayouts: [{ id: 'po1', affiliate_id: 'a1', method: 'manual', amount_cents: 4850, created_at: old }],
      failedPayouts: [{ id: 'po2', affiliate_id: 'a1', failure_reason: 'insufficient funds', created_at: old }],
      ordersMissingFees: 2,
      syncStates: [{ key: 'ledger_jobs', last_synced_at: '2026-12-09T11:30:00Z', last_status: 'ok', last_error: null }],
      publishedProducts: [],
    }, now);
    expect(alerts.map((a) => a.dedupe_key).sort()).toEqual(['fees:missing', 'fulfillment:o2', 'payout:failed_recent', 'payout:stuck:po1', 'webhook:stripe:charge.refunded']);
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

});

describe('17. Integration setup center', () => {
  const full = {
    SUPABASE_URL: 'https://abc.supabase.co', SUPABASE_ANON_KEY: 'anon-key-xxxxxxxxxxxxxxxx', SUPABASE_SERVICE_ROLE_KEY: 'service-secret-xxxxxxxxxxxx',
    VITE_SUPABASE_URL: 'https://abc.supabase.co', VITE_SUPABASE_ANON_KEY: 'anon-key-xxxxxxxxxxxxxxxx',
    STRIPE_SECRET_KEY: 'sk_test_abcdef', STRIPE_WEBHOOK_SECRET: 'whsec_abcdef',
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
    for (const secret of ['service-secret-xxxxxxxxxxxx', 'sk_test_abcdef', 're_secret_123456']) expect(serialized).not.toContain(secret);
  });

  it('validates the Stripe Connect and tax switches', () => {
    const stripe = configurationStatus({ ...full, STRIPE_CONNECT_ENABLED: 'yes', STRIPE_CONNECT_COUNTRY: 'usa' }).find((s) => s.id === 'stripe')!;
    expect(stripe.invalid.map((i) => i.name).sort()).toEqual(['STRIPE_CONNECT_COUNTRY', 'STRIPE_CONNECT_ENABLED']);
  });

  it('connection tests: missing config, Resend domain status and restricted keys', async () => {
    expect((await testIntegration('r2', full)).ok).toBe(false);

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
