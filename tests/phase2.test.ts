import { describe, expect, it } from 'vitest';
import { injectHead, productSeo, renderHead, STATIC_ROUTES } from '../shared/seo';
import { DEFAULT_FAQ, mergeFaq, mergeProgram } from '../shared/siteContent';
import { listMarketplace } from '../server/services/marketplace';
import { addProduct, makeDeps } from './helpers';

describe('marketplace sorting and commission filters (Phase 2 additions)', () => {
  function seed() {
    const ctx = makeDeps();
    addProduct(ctx.repo, { name: 'Cheap pct', price_cents: 1000, commission_type: 'percentage', commission_value: 5000, published_at: '2026-01-01' }); // 500
    addProduct(ctx.repo, { name: 'Pricey pct', price_cents: 20000, commission_type: 'percentage', commission_value: 3000, published_at: '2026-03-01' }); // 6000
    addProduct(ctx.repo, { name: 'Fixed', price_cents: 5000, commission_type: 'fixed', commission_value: 2000, published_at: '2026-02-01', featured: true }); // 2000
    addProduct(ctx.repo, { name: 'Sample', is_sample: true, price_cents: 3000 });
    return ctx;
  }
  it('sorts by price, newest and commission amount', async () => {
    const { deps } = seed();
    const names = async (sort: string) => (await listMarketplace(deps, { sort, real: '1' })).items.map((i) => i.name);
    expect(await names('price_asc')).toEqual(['Cheap pct', 'Fixed', 'Pricey pct']);
    expect(await names('price_desc')).toEqual(['Pricey pct', 'Fixed', 'Cheap pct']);
    expect(await names('commission_desc')).toEqual(['Pricey pct', 'Fixed', 'Cheap pct']);
    expect(await names('newest')).toEqual(['Pricey pct', 'Fixed', 'Cheap pct']);
    expect((await names('featured'))[0]).toBe('Fixed');
  });
  it('filters by commission type and commission-per-sale range, and can exclude samples', async () => {
    const { deps } = seed();
    expect((await listMarketplace(deps, { commissionType: 'fixed' })).items.map((i) => i.name)).toEqual(['Fixed']);
    expect((await listMarketplace(deps, { minCommissionCents: '1000', maxCommissionCents: '5000', real: '1' })).items.map((i) => i.name)).toEqual(['Fixed']);
    expect((await listMarketplace(deps, {})).total).toBe(4);
    expect((await listMarketplace(deps, { real: '1' })).total).toBe(3);
  });
  it('rejects unknown sort values', async () => {
    const { deps } = seed();
    await expect(listMarketplace(deps, { sort: 'drop table' })).rejects.toMatchObject({ status: 400 });
  });
});

describe('SEO head rendering', () => {
  const shell = '<html><head><!--seo:start--><title>x</title><!--seo:end--></head><body></body></html>';
  it('injects title, description, canonical, Open Graph and robots for static routes', () => {
    const html = injectHead(shell, STATIC_ROUTES[1], 'https://aff.example.com/');
    expect(html).toContain('<link rel="canonical" href="https://aff.example.com/marketplace" />');
    expect(html).toContain('property="og:title"');
    expect(html).toContain('content="index, follow"');
    expect(html).not.toContain('<title>x</title>');
  });
  it('escapes product content and emits Product JSON-LD that cannot break out of its script tag', () => {
    const meta = productSeo({ name: 'Evil "</script><script>alert(1)</script>', slug: 'evil', short_description: 'a < b', transformation_description: 'x', image_url: null, price_cents: 4900, currency: 'usd' });
    const head = renderHead(meta, 'https://aff.example.com');
    expect(head).not.toContain('</script><script>');
    expect(head).toContain('"@type":"Product"');
    expect(head).toContain('"price":"49.00"');
    expect(head).toContain('&quot;');
  });
  it('noindex routes are marked', () => {
    expect(renderHead({ title: 't', description: 'd', path: '/dashboard', noindex: true }, 'https://x.y')).toContain('noindex, nofollow');
  });
});

describe('admin-editable site content', () => {
  it('falls back to safe defaults and accepts admin overrides', () => {
    expect(mergeFaq(null)).toEqual(DEFAULT_FAQ);
    const merged = mergeFaq([{ q: '', a: 'Custom answer' }]);
    expect(merged[0]).toEqual({ q: DEFAULT_FAQ[0].q, a: 'Custom answer' });
    expect(mergeProgram({ payout_note: '  ' }).payout_note).toBe(mergeProgram(null).payout_note);
  });
  it('default copy makes no unsupported promises', () => {
    const all = DEFAULT_FAQ.map((f) => f.a).join(' ').toLowerCase();
    for (const banned of ['guaranteed income', 'free to join', 'paid weekly', 'paid monthly', '% commission on everything', 'get rich']) expect(all).not.toContain(banned);
    expect(all).toContain('no income is guaranteed');
  });
});
