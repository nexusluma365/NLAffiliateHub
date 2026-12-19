// External sales pages, Buy Now integration, verified thank-you delivery, automatic Connect payouts.
// Stripe/R2 are SIMULATED (tests/helpers.ts); the SQL for the new tables is covered by `npm run test:db`.
import { describe, expect, it } from 'vitest';
import type Stripe from 'stripe';
import { isApprovedUrl, normaliseDomain } from '../shared/urls';
import { onboardAffiliate, selectProductForUser } from '../server/services/affiliates';
import { buyRedirect, createCheckoutSession } from '../server/services/checkout';
import { runLedgerJobs } from '../server/services/commissions';
import { processConnectEvent } from '../server/services/connectWebhook';
import { accessSummary, completeCheckout } from '../server/services/delivery';
import { createDownloadUrl, describeDownloads } from '../server/services/downloads';
import { savePayoutSettings } from '../server/services/payouts';
import { validateForPublish } from '../server/services/publish';
import { processStripeEvent } from '../server/services/stripeWebhook';
import { handleGo, signClickId, verifyClickParam } from '../server/services/tracking';
import { APP, addAffiliateUser, addProduct, makeDeps, sessionFromCheckout, stripeEvent } from './helpers';

const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const DAY = 86_400_000;
const SALES = 'https://smartcreditmethod.com';
const THANKS = 'https://smartcreditmethod.com/thank-you';

async function externalProduct() {
  const ctx = makeDeps();
  ctx.repo.approvedDomains.push('smartcreditmethod.com');
  const product = addProduct(ctx.repo, { slug: 'smart-credit', name: 'Smart Credit DIY Playbook', price_cents: 9700, commission_value: 5000, sales_page_url: SALES, thank_you_page_url: THANKS });
  const asset = await ctx.repo.insertAsset({ product_id: product.id, asset_type: 'deliverable', storage_key: 'deliverables/smart-credit/playbook.pdf', file_name: 'playbook.pdf', mime_type: 'application/pdf', file_size: 10, verified: true });
  const { user, affiliate, profile } = addAffiliateUser(ctx.repo);
  await onboardAffiliate(ctx.deps, user);
  await selectProductForUser(ctx.deps, user, product.id);
  const publicId = ctx.repo.affiliates.get(affiliate.id)!.public_id;
  return { ...ctx, product, asset, user, affiliate, profile, publicId };
}

/** Visitor clicks the affiliate link and lands on the EXTERNAL sales page (no shared cookies). */
async function landOnSalesPage(ctx: Awaited<ReturnType<typeof externalProduct>>) {
  const go = await handleGo(ctx.deps, { method: 'GET', url: `${APP}/go/smart-credit?ref=${ctx.publicId}`, headers: new Headers({ 'user-agent': UA }), clientIp: '203.0.113.9' });
  return new URL(go.location);
}

function buy(ctx: { deps: Parameters<typeof buyRedirect>[0] }, query: string, ua = UA, client = 'buyer', cookie?: string) {
  return buyRedirect(ctx.deps, { slug: 'smart-credit', url: `${APP}/pay/smart-credit${query}`, method: 'GET', headers: new Headers({ 'user-agent': ua, ...(cookie ? { cookie } : {}) }), clientKey: client });
}

describe('redirect safety', () => {
  it('approves only exact https hosts', () => {
    expect(isApprovedUrl('https://smartcreditmethod.com/x', ['smartcreditmethod.com'])).toBe(true);
    expect(isApprovedUrl('http://smartcreditmethod.com', ['smartcreditmethod.com'])).toBe(false);
    expect(isApprovedUrl('https://smartcreditmethod.com.evil.io', ['smartcreditmethod.com'])).toBe(false);
    expect(isApprovedUrl('https://user:pw@smartcreditmethod.com', ['smartcreditmethod.com'])).toBe(false);
    expect(isApprovedUrl('javascript:alert(1)', ['smartcreditmethod.com'])).toBe(false);
    expect(normaliseDomain('HTTPS://WWW.SmartCreditMethod.com/path')).toBe('www.smartcreditmethod.com');
    expect(normaliseDomain('not a domain')).toBeNull();
  });
});

describe('signed click ids', () => {
  it('accepts only ids signed by /go', () => {
    const id = '0b7c9a2e-5d4f-4e3a-9b1c-2d3e4f5a6b7c';
    const signed = signClickId(id, 'secret-a');
    expect(verifyClickParam(signed, 'secret-a')).toBe(id);
    expect(verifyClickParam(signed, 'secret-b')).toBeNull();
    expect(verifyClickParam(`${id}.forgedforgedforgedforg`, 'secret-a')).toBeNull();
    expect(verifyClickParam(id, 'secret-a')).toBeNull();
  });
});

describe('external sales page + Buy Now', () => {
  it('affiliate link lands on the approved external sales page with a signed click id', async () => {
    const ctx = await externalProduct();
    const landed = await landOnSalesPage(ctx);
    expect(landed.origin + landed.pathname).toBe(`${SALES}/`);
    expect(verifyClickParam(landed.searchParams.get('nlc'), ctx.deps.config.ipHashSecret)).toBe(ctx.repo.clicks[0].id);
  });

  it('never redirects to an unapproved sales page (open-redirect protection)', async () => {
    const ctx = await externalProduct();
    ctx.repo.approvedDomains.length = 0;
    ctx.repo.products.get(ctx.product.id)!.sales_page_url = 'https://evil.example/phish';
    const go = await handleGo(ctx.deps, { method: 'GET', url: `${APP}/go/smart-credit?ref=${ctx.publicId}`, headers: new Headers({ 'user-agent': UA }), clientIp: null });
    expect(go.location.startsWith(`${APP}/offer/smart-credit`)).toBe(true);
  });

  it('Buy Now creates one Stripe session at the database price, crediting the affiliate through the external page', async () => {
    const ctx = await externalProduct();
    const nlc = (await landOnSalesPage(ctx)).searchParams.get('nlc')!;
    const url = await buy(ctx, `?nlc=${encodeURIComponent(nlc)}&price=1&price_cents=1&commission_value=10000`);
    expect(url).toMatch(/^https:\/\/checkout\.stripe\.com\//);
    const p = ctx.stripe.params[0];
    expect(p.line_items![0].price_data!.unit_amount).toBe(9700);
    expect(p.metadata!.affiliate_id).toBe(ctx.affiliate.id);
    expect(p.success_url).toBe(`${APP}/api/checkout/complete?session_id={CHECKOUT_SESSION_ID}`);
    expect(p.cancel_url).toBe(`${SALES}/?nl_checkout=canceled`);
    // A double press within the window reuses the same session.
    await buy(ctx, `?nlc=${encodeURIComponent(nlc)}`);
    expect(ctx.stripe.sessions).toHaveLength(1);
  });

  it('the permanent Pay URL credits the affiliate via the first-party cookie even without the script', async () => {
    const ctx = await externalProduct();
    const go = await handleGo(ctx.deps, { method: 'GET', url: `${APP}/go/smart-credit?ref=${ctx.publicId}`, headers: new Headers({ 'user-agent': UA }), clientIp: null });
    await buy(ctx, '', UA, 'buyer-cookie', go.setCookie!.split(';')[0]);
    expect(ctx.stripe.params[0].metadata!.affiliate_id).toBe(ctx.affiliate.id);
    expect(ctx.stripe.params[0].line_items![0].price_data!.unit_amount).toBe(9700);
  });

  it('the same Pay URL creates a fresh Stripe session for every buyer and picks up price changes', async () => {
    const ctx = await externalProduct();
    const a = await buy(ctx, '', UA, 'buyer-a');
    const b = await buy(ctx, '', UA, 'buyer-b');
    expect(a).not.toBe(b);
    ctx.repo.products.get(ctx.product.id)!.price_cents = 12700; // admin changed the price (after unpublish/republish)
    await buy(ctx, '', UA, 'buyer-c');
    expect(ctx.stripe.params.map((p) => p.line_items![0].price_data!.unit_amount)).toEqual([9700, 9700, 12700]);
  });

  it('forged or missing click ids buy at full price with no affiliate credit', async () => {
    const ctx = await externalProduct();
    await buy(ctx, `?nlc=${ctx.repo.clicks[0]?.id ?? '0b7c9a2e-5d4f-4e3a-9b1c-2d3e4f5a6b7c'}.AAAAAAAAAAAAAAAAAAAAAA`, UA, 'c1');
    await buy(ctx, '', UA, 'c2');
    expect(ctx.stripe.params.map((p) => p.metadata!.affiliate_id)).toEqual([undefined, undefined]);
    expect(ctx.stripe.params.every((p) => p.line_items![0].price_data!.unit_amount === 9700)).toBe(true);
  });

  it('bots never create checkout sessions; unavailable products go to a safe page', async () => {
    const ctx = await externalProduct();
    expect(await buy(ctx, '', 'facebookexternalhit/1.1')).toBe(`${APP}/offer/smart-credit`);
    ctx.repo.products.get(ctx.product.id)!.status = 'draft';
    expect(await buy(ctx, '')).toBe(`${APP}/checkout/unavailable?product=smart-credit&reason=not_found`);
    expect(await buyRedirect(ctx.deps, { slug: '../etc', url: `${APP}/buy/x`, method: 'GET', headers: new Headers({ 'user-agent': UA }), clientKey: 'k' })).toBe(`${APP}/marketplace`);
    expect(ctx.stripe.sessions).toHaveLength(0);
  });
});

describe('verified thank-you page delivery', () => {
  async function paidCheckout() {
    const ctx = await externalProduct();
    const nlc = (await landOnSalesPage(ctx)).searchParams.get('nlc')!;
    await buy(ctx, `?nlc=${encodeURIComponent(nlc)}`);
    const session = sessionFromCheckout(ctx.stripe);
    ctx.stripe.retrievable.set(session.id, session);
    return { ...ctx, session };
  }

  it('returning from Stripe BEFORE the webhook still fulfils once, credits the affiliate and sends the buyer to the thank-you page', async () => {
    const ctx = await paidCheckout();
    const to = new URL(await completeCheckout(ctx.deps, ctx.session.id));
    expect(to.origin + to.pathname).toBe(THANKS);
    const token = to.searchParams.get('nl_access')!;
    expect(token.length).toBeGreaterThan(30);
    const order = [...ctx.repo.orders.values()][0];
    expect(order).toMatchObject({ payment_status: 'paid', affiliate_id: ctx.affiliate.id });
    expect((await ctx.repo.getCommissionByOrder(order.id))!.amount_cents).toBe(4850);
    // The late webhook and a page refresh change nothing.
    await processStripeEvent(ctx.deps, stripeEvent('evt_late', 'checkout.session.completed', ctx.session));
    await completeCheckout(ctx.deps, ctx.session.id);
    expect(ctx.repo.orders.size).toBe(1);
    expect(ctx.repo.commissions.size).toBe(1);
    expect(ctx.mailer.sent.filter((m) => m.to === 'buyer@example.com')).toHaveLength(1);
    // The token opens the download (summary for the widget, files, signed URL) without any order id.
    expect(await accessSummary(ctx.deps, token)).toMatchObject({ valid: true, productName: 'Smart Credit DIY Playbook', status: 'ready', downloadUrl: `${APP}/access?t=${token}` });
    const info = await describeDownloads(ctx.deps, { accessToken: token }, null);
    const dl = await createDownloadUrl(ctx.deps, { accessToken: token, assetId: info.files[0].id }, null, 'ip');
    expect(dl.url).toContain('X-Amz-Signature');
  });

  it('access tokens expire, cannot be guessed, and do not unlock other orders', async () => {
    const ctx = await paidCheckout();
    const token = new URL(await completeCheckout(ctx.deps, ctx.session.id)).searchParams.get('nl_access')!;
    expect(await accessSummary(ctx.deps, 'x'.repeat(43))).toEqual({ valid: false });
    await expect(describeDownloads(ctx.deps, { accessToken: token, orderId: '00000000-0000-4000-8000-000000000000' }, null)).rejects.toMatchObject({ status: 404 });
    ctx.repo.clock = () => new Date(Date.now() + 25 * 3600_000);
    ctx.deps.now = ctx.repo.clock;
    expect(await accessSummary(ctx.deps, token)).toEqual({ valid: false });
    await expect(describeDownloads(ctx.deps, { accessToken: token }, null)).rejects.toMatchObject({ status: 404 });
  });

  it('unpaid or processing sessions never reach the thank-you page or a download', async () => {
    const ctx = await paidCheckout();
    ctx.stripe.retrievable.set(ctx.session.id, { ...ctx.session, payment_status: 'unpaid' } as Stripe.Checkout.Session);
    expect(await completeCheckout(ctx.deps, ctx.session.id)).toBe(`${APP}/checkout/success?session_id=${ctx.session.id}`);
    expect(ctx.repo.entitlements.size).toBe(0);
    expect(ctx.repo.deliveryTokens).toHaveLength(0);
    await expect(completeCheckout(ctx.deps, 'not-a-session')).rejects.toMatchObject({ status: 400 });
  });

  it('falls back to the hosted thank-you page when the external one is unapproved', async () => {
    const ctx = await paidCheckout();
    ctx.repo.products.get(ctx.product.id)!.thank_you_page_url = 'https://evil.example/thanks';
    const to = await completeCheckout(ctx.deps, ctx.session.id);
    expect(to.startsWith(`${APP}/checkout/success?session_id=${ctx.session.id}&access=`)).toBe(true);
  });

  it('publish approves https sales and thank-you domains automatically, and rejects http pages', async () => {
    const ctx = await externalProduct();
    ctx.repo.approvedDomains.length = 0;
    const { checks, fixes } = await validateForPublish(ctx.deps, ctx.product.id);
    expect(checks.filter((c) => !c.ok && c.key !== 'deliverables')).toEqual([]);
    expect(checks.find((c) => c.key === 'tracking')).toBeUndefined();
    expect(fixes.approveDomains).toEqual(['smartcreditmethod.com']);
    const p = ctx.repo.products.get(ctx.product.id)!;
    const saved = p.thank_you_page_url;
    p.thank_you_page_url = saved!.replace('https://', 'http://');
    expect((await validateForPublish(ctx.deps, ctx.product.id)).checks.find((c) => c.key === 'thank_you_page')!.ok).toBe(false);
    p.thank_you_page_url = saved;
  });
});

describe('automatic Stripe Connect payouts', () => {
  async function payable() {
    const ctx = await externalProduct();
    const nlc = (await landOnSalesPage(ctx)).searchParams.get('nlc')!;
    await buy(ctx, `?nlc=${encodeURIComponent(nlc)}`);
    await processStripeEvent(ctx.deps, stripeEvent('evt_p', 'checkout.session.completed', sessionFromCheckout(ctx.stripe)));
    await savePayoutSettings(ctx.deps, ctx.user, { method: 'stripe_connect' });
    const acct = ctx.repo.affiliates.get(ctx.affiliate.id)!.stripe_connect_account_id!;
    ctx.stripe.accounts.set(acct, { id: acct, payoutsEnabled: true, detailsSubmitted: true, transfersActive: true });
    return { ...ctx, acct };
  }

  it('transfers once, only after the holding period, and never twice', async () => {
    const ctx = await payable();
    expect((await runLedgerJobs(ctx.deps)).payouts).toBe(0); // still pending
    ctx.repo.clock = () => new Date(Date.now() + 31 * DAY);
    expect((await runLedgerJobs(ctx.deps)).payouts).toBe(1);
    await runLedgerJobs(ctx.deps);
    expect(ctx.stripe.transfers).toHaveLength(1);
    expect(ctx.stripe.transfers[0]).toMatchObject({ amountCents: 4850, destination: ctx.acct });
  });

  it('waits when the available Stripe balance is too low, and respects the off switch', async () => {
    const ctx = await payable();
    ctx.repo.clock = () => new Date(Date.now() + 31 * DAY);
    ctx.stripe.availableCents = 1000;
    await runLedgerJobs(ctx.deps);
    expect(ctx.stripe.transfers).toHaveLength(0);
    expect([...ctx.repo.commissions.values()][0].status).toBe('approved');
    ctx.stripe.availableCents = 100_000;
    ctx.repo.settings.auto_payouts = false;
    await runLedgerJobs(ctx.deps);
    expect(ctx.stripe.transfers).toHaveLength(0);
    ctx.repo.settings.auto_payouts = true;
    await runLedgerJobs(ctx.deps);
    expect(ctx.stripe.transfers).toHaveLength(1);
  });

  it('Connect webhook marks the bank deposit, once', async () => {
    const ctx = await payable();
    ctx.repo.clock = () => new Date(Date.now() + 31 * DAY);
    await runLedgerJobs(ctx.deps);
    const later = Math.floor((Date.now() + 32 * DAY) / 1000);
    const ev = { id: 'evt_po', type: 'payout.paid', account: ctx.acct, created: later, data: { object: { id: 'po_1', created: later, arrival_date: later } } } as unknown as Stripe.Event;
    expect(await processConnectEvent(ctx.deps, ev)).toBe('processed');
    expect(await processConnectEvent(ctx.deps, ev)).toBe('duplicate');
    const payout = [...ctx.repo.payouts.values()][0];
    expect(payout).toMatchObject({ status: 'paid', bank_payout_id: 'po_1' });
    expect(payout.bank_paid_at).toBeTruthy();
    const restricted = { id: 'evt_acct', type: 'account.updated', account: ctx.acct, created: later, data: { object: { id: ctx.acct, payouts_enabled: false, capabilities: { transfers: 'inactive' } } } } as unknown as Stripe.Event;
    await processConnectEvent(ctx.deps, restricted);
    expect(ctx.repo.affiliates.get(ctx.affiliate.id)!.stripe_payouts_enabled).toBe(false);
  });

  it('onboards affiliates to a transfers-only account; other countries get the recipient agreement', async () => {
    const home = await externalProduct();
    await savePayoutSettings(home.deps, home.user, { method: 'stripe_connect' });
    expect(home.stripe.accountCreates[0]).toMatchObject({ country: 'US', recipient: false });
    const abroad = await externalProduct();
    const r = await savePayoutSettings(abroad.deps, abroad.user, { method: 'stripe_connect', country: 'ca' });
    expect(abroad.stripe.accountCreates[0]).toMatchObject({ country: 'CA', recipient: true });
    expect(r).toMatchObject({ method: 'stripe_connect' });
    // Continuing setup reuses the existing account instead of creating another one.
    await savePayoutSettings(abroad.deps, abroad.user, { method: 'stripe_connect', country: 'GB' });
    expect(abroad.stripe.accountCreates).toHaveLength(1);
    await expect(savePayoutSettings(abroad.deps, abroad.user, { method: 'stripe_connect', country: 'Canada' })).rejects.toThrow();
  });

  it('a disconnected Stripe account stops transfers but keeps the commission payable', async () => {
    const ctx = await payable();
    const later = Math.floor((Date.now() + 31 * DAY) / 1000);
    const ev = { id: 'evt_deauth', type: 'account.application.deauthorized', account: ctx.acct, created: later, data: { object: { id: 'ca_x' } } } as unknown as Stripe.Event;
    expect(await processConnectEvent(ctx.deps, ev)).toBe('processed');
    expect(await processConnectEvent(ctx.deps, ev)).toBe('duplicate');
    const aff = ctx.repo.affiliates.get(ctx.affiliate.id)!;
    expect(aff).toMatchObject({ stripe_payouts_enabled: false, stripe_connect_account_id: null });
    ctx.repo.clock = () => new Date(Date.now() + 31 * DAY);
    await runLedgerJobs(ctx.deps);
    expect(ctx.stripe.transfers).toHaveLength(0);
    expect([...ctx.repo.commissions.values()][0].status).toBe('approved');
  });

  it('a regular POST checkout from the hosted page still works with the signed click id', async () => {
    const ctx = await externalProduct();
    const nlc = (await landOnSalesPage(ctx)).searchParams.get('nlc')!;
    await createCheckoutSession(ctx.deps, { slug: 'smart-credit', clickId: nlc, requestId: 'press-0001' }, { clientKey: 'k', cookieHeader: null });
    expect(ctx.stripe.params[0].metadata!.affiliate_id).toBe(ctx.affiliate.id);
  });
});
