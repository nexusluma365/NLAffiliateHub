// Test C — affiliate referral: /go link → sales page → checkout with server-side attribution.
import { describe, expect, it } from 'vitest';
import { onboardAffiliate, selectProductForUser, setAffiliateStatus } from '../server/services/affiliates';
import { createCheckoutSession } from '../server/services/checkout';
import { deviceOf, handleGo, isBot } from '../server/services/tracking';
import { APP, addAffiliateUser, addProduct, makeDeps } from './helpers';

const BROWSER = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

function goRequest(path: string, headers: Record<string, string> = {}, method = 'GET') {
  return { method, url: `${APP}${path}`, headers: new Headers({ 'user-agent': BROWSER, ...headers }), clientIp: '203.0.113.7' };
}

function cookieFrom(setCookie: string | null) {
  return setCookie ? setCookie.split(';')[0] : null;
}

async function promoting() {
  const ctx = makeDeps();
  const product = addProduct(ctx.repo, { slug: 'smart-credit', name: 'Smart Credit DIY Playbook', price_cents: 9700, commission_value: 5000, commission_display: '50%' });
  const { user, affiliate } = addAffiliateUser(ctx.repo);
  await onboardAffiliate(ctx.deps, user);
  await selectProductForUser(ctx.deps, user, product.id);
  const publicId = ctx.repo.affiliates.get(affiliate.id)!.public_id;
  return { ...ctx, product, user, affiliate, publicId };
}

describe('Test C — referral link tracking', () => {
  it('records the click, sets a first-party cookie and redirects to the correct sales page', async () => {
    const { deps, repo, publicId } = await promoting();
    const r = await handleGo(deps, goRequest(`/go/smart-credit?ref=${publicId}&utm_source=youtube&evil=<x>`, { referer: 'https://www.youtube.com/watch?v=1' }));
    const loc = new URL(r.location);
    expect(loc.origin + loc.pathname).toBe(`${APP}/offer/smart-credit`);
    expect(loc.searchParams.get('utm_source')).toBe('youtube');
    expect(loc.searchParams.get('evil')).toBeNull();
    expect(loc.searchParams.get('nlc')).toMatch(new RegExp(`^${repo.clicks[0].id}\\.[A-Za-z0-9_-]{22}$`)); // signed click id
    expect(r.setCookie).toMatch(/^nl_vid=[A-Za-z0-9_-]{24}; Max-Age=\d+; Path=\/; HttpOnly; SameSite=Lax; Secure$/);
    expect(repo.clicks).toHaveLength(1);
    expect(repo.clicks[0]).toMatchObject({ eligible: true, is_unique: true, device: 'mobile' });
    expect(repo.clicks[0].ip_hash).not.toContain('203.0.113.7');
  });

  it('counts a repeat click from the same browser as non-unique and keeps the cookie', async () => {
    const { deps, repo, publicId } = await promoting();
    const first = await handleGo(deps, goRequest(`/go/smart-credit?ref=${publicId}`));
    const second = await handleGo(deps, goRequest(`/go/smart-credit?ref=${publicId}`, { cookie: cookieFrom(first.setCookie)! }));
    expect(second.setCookie).toBeNull();
    expect(repo.clicks.map((c) => c.is_unique)).toEqual([true, false]);
  });

  it('never records bots, link previews or prefetches, but still redirects them', async () => {
    const { deps, repo, publicId } = await promoting();
    for (const ua of ['facebookexternalhit/1.1', 'Googlebot/2.1', 'Slackbot-LinkExpanding 1.0', 'curl/8.1', '']) {
      const r = await handleGo(deps, goRequest(`/go/smart-credit?ref=${publicId}`, { 'user-agent': ua }));
      expect(r.location).toContain('/offer/smart-credit');
      expect(r.setCookie).toBeNull();
    }
    await handleGo(deps, goRequest(`/go/smart-credit?ref=${publicId}`, { 'sec-purpose': 'prefetch' }));
    await handleGo(deps, goRequest(`/go/smart-credit?ref=${publicId}`, {}, 'HEAD'));
    expect(repo.clicks).toHaveLength(0);
    expect(isBot('GET', new Headers({ 'user-agent': BROWSER }))).toBe(false);
    expect(deviceOf(BROWSER)).toBe('mobile');
  });

  it('handles invalid referral links without dead ends', async () => {
    const { deps, repo } = await promoting();
    expect((await handleGo(deps, goRequest('/go/smart-credit?ref=NL-AF-999999'))).location).toContain('/offer/smart-credit');
    expect((await handleGo(deps, goRequest('/go/smart-credit?ref=garbage'))).location).toContain('/offer/smart-credit');
    expect((await handleGo(deps, goRequest('/go/smart-credit'))).location).toContain('/offer/smart-credit');
    expect((await handleGo(deps, goRequest('/go/no-such-product?ref=NL-AF-001001'))).location).toBe(`${APP}/marketplace`);
    expect((await handleGo(deps, goRequest('/go/../../etc?ref=x'))).location).toBe(`${APP}/marketplace`);
    expect(repo.clicks).toHaveLength(0);
  });

  it('clicks on a product the affiliate does not promote (or while suspended) are recorded as ineligible', async () => {
    const { deps, repo, publicId, affiliate } = await promoting();
    addProduct(repo, { slug: 'other-product' });
    const r = await handleGo(deps, goRequest(`/go/other-product?ref=${publicId}`));
    expect(new URL(r.location).searchParams.get('nlc')).toBeNull();
    expect(repo.clicks[0]).toMatchObject({ eligible: false, ineligible_reason: 'product_not_selected' });
    await setAffiliateStatus(deps, 'admin', affiliate.id, 'suspend');
    await handleGo(deps, goRequest(`/go/smart-credit?ref=${publicId}`));
    expect(repo.clicks[1]).toMatchObject({ eligible: false, ineligible_reason: 'affiliate_suspended' });
  });

  it('still redirects when the database is down (customer journey is never blocked)', async () => {
    const { deps, repo, publicId } = await promoting();
    repo.recordClick = async () => { throw new Error('db down'); };
    const r = await handleGo(deps, goRequest(`/go/smart-credit?ref=${publicId}`));
    expect(r.location).toBe(`${APP}/offer/smart-credit`);
  });
});

describe('Test C — checkout attribution is resolved on the server', () => {
  it('a referred checkout carries the affiliate and the commission snapshot from the database', async () => {
    const { deps, repo, stripe, publicId, affiliate, product } = await promoting();
    const go = await handleGo(deps, goRequest(`/go/smart-credit?ref=${publicId}`));
    await createCheckoutSession(deps, { slug: 'smart-credit', requestId: 'press-0001' }, { clientKey: 'k', cookieHeader: cookieFrom(go.setCookie) });
    const params = stripe.params[0];
    expect(params.line_items![0].price_data!.unit_amount).toBe(9700);
    expect(params.metadata).toMatchObject({ product_id: product.id, affiliate_id: affiliate.id, click_id: repo.clicks[0].id });
    const checkout = [...repo.checkouts.values()][0];
    expect(checkout).toMatchObject({ affiliate_id: affiliate.id, unit_amount_cents: 9700, commission_type: 'percentage', commission_value: 5000, status: 'open' });
    expect(params.client_reference_id).toBe(checkout.id);
  });

  it('falls back to the click id on the sales page when the cookie is missing', async () => {
    const { deps, repo, stripe, publicId, affiliate } = await promoting();
    const go = await handleGo(deps, goRequest(`/go/smart-credit?ref=${publicId}`));
    const signed = new URL(go.location).searchParams.get('nlc')!;
    await createCheckoutSession(deps, { slug: 'smart-credit', clickId: signed }, { clientKey: 'k', cookieHeader: null });
    expect(stripe.params[0].metadata!.affiliate_id).toBe(affiliate.id);
    expect([...repo.checkouts.values()][0].click_id).toBe(signed.split('.')[0]);
  });

  it('an organic visitor checks out through the same flow with no affiliate', async () => {
    const { deps, stripe } = await promoting();
    await createCheckoutSession(deps, { slug: 'smart-credit' }, { clientKey: 'k', cookieHeader: null });
    expect(stripe.params[0].metadata!.affiliate_id).toBeUndefined();
  });

  it('a click for one product never credits a purchase of another product', async () => {
    const { deps, repo, stripe, publicId } = await promoting();
    addProduct(repo, { slug: 'unrelated' });
    const go = await handleGo(deps, goRequest(`/go/smart-credit?ref=${publicId}`));
    await createCheckoutSession(deps, { slug: 'unrelated' }, { clientKey: 'k', cookieHeader: cookieFrom(go.setCookie) });
    expect(stripe.params[0].metadata!.affiliate_id).toBeUndefined();
  });

  it('last click wins between two affiliates, and clicks outside the 30-day window do not count', async () => {
    const { deps, repo, stripe, publicId, product } = await promoting();
    const bob = addAffiliateUser(repo, 'bob@example.com');
    await onboardAffiliate(deps, bob.user);
    await selectProductForUser(deps, bob.user, product.id);
    const first = await handleGo(deps, goRequest(`/go/smart-credit?ref=${publicId}`));
    const cookie = cookieFrom(first.setCookie)!;
    await handleGo(deps, goRequest(`/go/smart-credit?ref=${repo.affiliates.get(bob.affiliate.id)!.public_id}`, { cookie }));
    await createCheckoutSession(deps, { slug: 'smart-credit', requestId: 'press-aaaa' }, { clientKey: 'k', cookieHeader: cookie });
    expect(stripe.params[0].metadata!.affiliate_id).toBe(bob.affiliate.id);

    for (const c of repo.clicks) c.created_at = new Date(Date.now() - 31 * 86_400_000).toISOString();
    await createCheckoutSession(deps, { slug: 'smart-credit', requestId: 'press-bbbb' }, { clientKey: 'k', cookieHeader: cookie });
    expect(stripe.params[1].metadata!.affiliate_id).toBeUndefined();
  });

  it('ignores client-supplied prices, commissions and affiliate ids', async () => {
    const { deps, stripe } = await promoting();
    await createCheckoutSession(deps, { slug: 'smart-credit', price_cents: 1, commission_value: 10000, affiliate_id: 'x', affiliate: 'NL-AF-000001' }, { clientKey: 'k', cookieHeader: null });
    expect(stripe.params[0].line_items![0].price_data!.unit_amount).toBe(9700);
    expect(stripe.params[0].metadata!.affiliate_id).toBeUndefined();
  });

  it('a repeated Buy press reuses one checkout snapshot and one Stripe session', async () => {
    const { deps, repo, stripe } = await promoting();
    const a = await createCheckoutSession(deps, { slug: 'smart-credit', requestId: 'same-press-1' }, { clientKey: 'k', cookieHeader: null });
    const b = await createCheckoutSession(deps, { slug: 'smart-credit', requestId: 'same-press-1' }, { clientKey: 'k', cookieHeader: null });
    expect(a.sessionId).toBe(b.sessionId);
    expect(stripe.sessions).toHaveLength(1);
    expect(repo.checkouts.size).toBe(1);
  });

  it('a Stripe outage marks the checkout failed and returns a retryable error', async () => {
    const { deps, repo, stripe } = await promoting();
    stripe.failCheckout = new Error('stripe 503');
    await expect(createCheckoutSession(deps, { slug: 'smart-credit' }, { clientKey: 'k', cookieHeader: null })).rejects.toMatchObject({ provider: 'stripe' });
    expect([...repo.checkouts.values()][0]).toMatchObject({ status: 'failed' });
  });
});
