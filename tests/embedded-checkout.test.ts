import { describe, expect, it } from 'vitest';
import { buyRedirect, embeddedCheckout } from '../server/services/checkout';
import { APP, addProduct, makeDeps } from './helpers';

const req = (slug: string, query = '') => ({ slug, url: `${APP}/pay/${slug}${query}`, method: 'GET', headers: new Headers({ 'user-agent': 'Mozilla/5.0 (Macintosh) Chrome/131.0' }), clientKey: 'buyer' });

describe('on-site embedded checkout', () => {
  it('Pay URL opens the on-site checkout page when a publishable key is configured', async () => {
    const { deps, repo } = makeDeps({ stripePublishableKey: 'pk_test_123' });
    addProduct(repo, { slug: 'focus', status: 'published' });
    expect(await buyRedirect(deps, req('focus', '?nlc=abc'))).toBe(`${APP}/checkout/focus?nlc=abc`);
  });

  it('Pay URL for an unpublished product goes to the unavailable page', async () => {
    const { deps, repo } = makeDeps({ stripePublishableKey: 'pk_test_123' });
    addProduct(repo, { slug: 'draft', status: 'draft' });
    expect(await buyRedirect(deps, req('draft'))).toBe(`${APP}/checkout/unavailable?product=draft&reason=not_found`);
  });

  it('without a publishable key the Pay URL still redirects to Stripe-hosted checkout', async () => {
    const { deps, repo } = makeDeps();
    addProduct(repo, { slug: 'focus', status: 'published' });
    expect(await buyRedirect(deps, req('focus'))).toMatch(/^https:\/\/checkout\.stripe\.com\//);
  });

  it('creates an embedded session at the server price that returns to the verified thank-you flow', async () => {
    const { deps, repo, stripe } = makeDeps({ stripePublishableKey: 'pk_test_123' });
    addProduct(repo, { slug: 'focus', status: 'published', price_cents: 9700, name: 'Focus Workbook' });
    const res = await embeddedCheckout(deps, { slug: 'focus', requestId: 'req-12345678' }, { clientKey: 'buyer', cookieHeader: null });
    expect(res).toMatchObject({ publishableKey: 'pk_test_123', product: { name: 'Focus Workbook', priceCents: 9700 } });
    expect(res.clientSecret).toContain('_secret_');
    const params = stripe.params[0];
    expect(params.ui_mode).toBe('embedded');
    expect(params.return_url).toBe(`${APP}/api/checkout/complete?session_id={CHECKOUT_SESSION_ID}`);
    expect(params.success_url).toBeUndefined();
    expect(params.cancel_url).toBeUndefined();
    expect(params.line_items?.[0].price_data?.unit_amount).toBe(9700);
  });

  it('refuses when on-site checkout is not configured', async () => {
    const { deps, repo } = makeDeps();
    addProduct(repo, { slug: 'focus', status: 'published' });
    await expect(embeddedCheckout(deps, { slug: 'focus' }, { clientKey: 'buyer', cookieHeader: null })).rejects.toMatchObject({ code: 'embedded_disabled' });
  });
});
