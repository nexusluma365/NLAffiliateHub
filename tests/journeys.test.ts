// End-to-end journeys through the real services with in-memory persistence and SIMULATED providers.
// Live provider behaviour (Stripe, Supabase, R2, Resend) is verified by the manual acceptance test in
// docs/TESTING.md; database rules are verified on real PostgreSQL by `npm run test:db`.
import Stripe from 'stripe';
import { describe, expect, it } from 'vitest';
import { createStripeGateway } from '../server/clients/stripe';
import { requireAdmin } from '../server/http';
import { onboardAffiliate, selectProductForUser } from '../server/services/affiliates';
import { createCheckoutSession } from '../server/services/checkout';
import { runLedgerJobs } from '../server/services/commissions';
import { createDownloadUrl, describeDownloads } from '../server/services/downloads';
import { publishProduct } from '../server/services/publish';
import { runPayouts, savePayoutSettings } from '../server/services/payouts';
import { processStripeEvent } from '../server/services/stripeWebhook';
import { handleGo } from '../server/services/tracking';
import { APP, addAffiliateUser, addProduct, makeDeps, sessionFromCheckout, stripeEvent, tokenFromEmail } from './helpers';

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';
const DAY = 86_400_000;

describe('Acceptance journey: $97 product at 50% → $48.50 commission → download → payout → refund', () => {
  it('runs the whole affiliate → customer → admin flow', async () => {
    const { deps, repo, stripe, storage, mailer } = makeDeps();

    // Admin publishes two products with different commission rates (no code changes).
    const credit = addProduct(repo, { slug: 'smart-credit', name: 'Smart Credit DIY Playbook', price_cents: 9700, commission_value: 5000, status: 'ready_for_review' });
    const skills = addProduct(repo, { slug: 'digital-skills', name: 'Complete Digital Skill Bundle', price_cents: 102_700, commission_value: 3000, status: 'ready_for_review' });
    for (const p of [credit, skills]) {
      repo.licenses.set(p.id, { product_id: p.id, supplier_name: 'Nexus Luma LLC', license_type: 'owned', permitted_uses: '', license_document_key: null, verification_status: 'verified' });
      const asset = await repo.insertAsset({ product_id: p.id, asset_type: 'deliverable', storage_key: `products/${p.slug}/file.zip`, file_name: `${p.slug}.zip`, mime_type: 'application/zip', file_size: 100, verified: true });
      storage.objects.set(`private:${asset.storage_key}`, { size: 100, contentType: 'application/zip' });
      expect((await publishProduct(deps, 'admin', p.id)).published).toBe(true);
    }

    // Affiliate signs up, verifies, selects both products and copies the links.
    const { user, affiliate } = addAffiliateUser(repo);
    expect((await onboardAffiliate(deps, user)).status).toBe('ready');
    const link1 = (await selectProductForUser(deps, user, credit.id)).referral_url!;
    const link2 = (await selectProductForUser(deps, user, skills.id)).referral_url!;
    const publicId = repo.affiliates.get(affiliate.id)!.public_id;
    expect(link1).toBe(`${APP}/go/smart-credit?ref=${publicId}`);
    expect(link2).toBe(`${APP}/go/digital-skills?ref=${publicId}`);
    await expect(selectProductForUser(deps, user, addProduct(repo).id)).rejects.toMatchObject({ code: 'selection_limit' });

    // Customer opens the link in a new browser, lands on the sales page and clicks Buy.
    const go = await handleGo(deps, { method: 'GET', url: link1, headers: new Headers({ 'user-agent': UA }), clientIp: '198.51.100.4' });
    expect(new URL(go.location).pathname).toBe('/offer/smart-credit');
    const cookie = go.setCookie!.split(';')[0];
    const { url } = await createCheckoutSession(deps, { slug: 'smart-credit', requestId: 'buy-00001' }, { clientKey: 'cust', cookieHeader: cookie });
    expect(url).toMatch(/^https:\/\/checkout\.stripe\.com\//);

    // Stripe confirms payment by webhook.
    const session = sessionFromCheckout(stripe);
    await processStripeEvent(deps, stripeEvent('evt_1', 'checkout.session.completed', session));
    const order = (await repo.getOrderBySession(session.id))!;
    expect(repo.orders.size).toBe(1);
    expect(order).toMatchObject({ payment_status: 'paid', affiliate_id: affiliate.id, amount_cents: 9700 });
    const commission = (await repo.getCommissionByOrder(order.id))!;
    expect(commission).toMatchObject({ amount_cents: 4850, status: 'pending' });

    // Customer downloads through a short-lived signed URL.
    const token = tokenFromEmail(mailer.sent.find((m) => m.to === 'buyer@example.com')!.text);
    const info = await describeDownloads(deps, { orderId: order.id, token }, null);
    const dl = await createDownloadUrl(deps, { orderId: order.id, token, assetId: info.files[0].id }, null, 'cust');
    expect(dl.url).toContain('X-Amz-Signature');

    // Holding period ends → approved → payout via Stripe Connect.
    repo.clock = () => new Date(Date.now() + 31 * DAY);
    await runLedgerJobs(deps);
    await savePayoutSettings(deps, user, { method: 'stripe_connect' });
    const acct = repo.affiliates.get(affiliate.id)!.stripe_connect_account_id!;
    stripe.accounts.set(acct, { id: acct, payoutsEnabled: true, detailsSubmitted: true, transfersActive: true });
    expect((await runPayouts(deps, 'admin'))[0]).toMatchObject({ outcome: 'paid', amountCents: 4850 });
    expect((await repo.getCommission(commission.id))!.status).toBe('paid');

    // A later refund reverses the commission and carries a -$48.50 balance into the next payout.
    await processStripeEvent(deps, stripeEvent('evt_r', 'charge.refunded', { id: 'ch', payment_intent: order.stripe_payment_intent_id, amount: 9700, amount_refunded: 9700, refunded: true, currency: 'usd' }));
    expect((await repo.getCommission(commission.id))!.status).toBe('reversed');
    expect((await repo.listPayableBalances()).find((b) => b.affiliate_id === affiliate.id)!.available_cents).toBe(-4850);
    await expect(describeDownloads(deps, { orderId: order.id, token }, null)).rejects.toMatchObject({ status: 410 });
  });
});

describe('Test G — security', () => {
  it('forged or tampered webhooks are rejected by real Stripe signature verification', () => {
    const secret = 'whsec_test_secret_value';
    const gw = createStripeGateway('sk_test_dummy', secret);
    const payload = JSON.stringify({ id: 'evt_1', object: 'event', type: 'checkout.session.completed', data: { object: {} } });
    const stripe = new Stripe('sk_test_dummy');
    const good = stripe.webhooks.generateTestHeaderString({ payload, secret });
    expect(gw.constructEvent(payload, good).id).toBe('evt_1');
    expect(() => gw.constructEvent(payload.replace('evt_1', 'evt_2'), good)).toThrow();
    const forged = stripe.webhooks.generateTestHeaderString({ payload, secret: 'whsec_attacker' });
    expect(() => gw.constructEvent(payload, forged)).toThrow();
    const old = stripe.webhooks.generateTestHeaderString({ payload, secret, timestamp: Math.floor(Date.now() / 1000) - 3600 });
    expect(() => gw.constructEvent(payload, old)).toThrow(); // replayed outside the 5-minute tolerance
  });

  it('replayed webhook events cannot create duplicate commissions', async () => {
    const { deps, repo, stripe } = makeDeps();
    const p = addProduct(repo, { slug: 'p1' });
    const { user, affiliate } = addAffiliateUser(repo);
    await onboardAffiliate(deps, user);
    await selectProductForUser(deps, user, p.id);
    const go = await handleGo(deps, { method: 'GET', url: `${APP}/go/p1?ref=${repo.affiliates.get(affiliate.id)!.public_id}`, headers: new Headers({ 'user-agent': UA }), clientIp: null });
    await createCheckoutSession(deps, { slug: 'p1' }, { clientKey: 'c', cookieHeader: go.setCookie!.split(';')[0] });
    const s = sessionFromCheckout(stripe);
    for (const id of ['evt_a', 'evt_a', 'evt_b', 'evt_c']) await processStripeEvent(deps, stripeEvent(id, 'checkout.session.completed', s));
    expect(repo.commissions.size).toBe(1);
    expect(repo.ledger).toHaveLength(1);
  });

  it('ordinary users cannot pass the admin check', async () => {
    const { repo } = makeDeps();
    const { user, profile } = addAffiliateUser(repo);
    await expect(requireAdmin(repo, user)).rejects.toMatchObject({ status: 403 });
    profile.role = 'admin';
    await expect(requireAdmin(repo, user)).resolves.toMatchObject({ role: 'admin' });
  });

  it('a customer cannot download an unpaid or unknown order', async () => {
    const { deps, repo } = makeDeps();
    const p = addProduct(repo);
    await createCheckoutSession(deps, { slug: p.slug }, { clientKey: 'c', cookieHeader: null });
    await expect(describeDownloads(deps, { orderId: '00000000-0000-4000-8000-000000000000' }, null)).rejects.toMatchObject({ status: 404 });
    expect(repo.entitlements.size).toBe(0);
  });
});
