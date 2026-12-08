// Responsive UI smoke test (layout QA, not an integration test).
// Serves the production build, stubs network calls with clearly-fake FIXTURE data,
// and checks every key route at 375/768/1024/1440px for horizontal overflow, console
// errors, and basic interactions (mobile drawer, FAQ accordion). Screenshots → ui-report/.
//
// Usage: npm run build (with VITE_SUPABASE_URL=http://supabase.test VITE_SUPABASE_ANON_KEY=test)
//        node scripts/ui-smoke.mjs
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';

const PORT = 4179;
const BASE = `http://localhost:${PORT}`;
const OUT = 'ui-report';
const WIDTHS = [375, 768, 1024, 1440];
const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome';
mkdirSync(OUT, { recursive: true });

// ---------------------------------------------------------------- fixtures
const cat = (id, name) => ({ id, name, slug: name.toLowerCase().replace(/\W+/g, '-'), description: null });
const CATS = [cat('c1', 'Business'), cat('c2', 'Artificial Intelligence'), cat('c3', 'Personal Finance'), cat('c4', 'Marketing')];
const product = (i) => ({
  id: `00000000-0000-4000-8000-0000000000${String(i).padStart(2, '0')}`,
  slug: `fixture-product-${i}`,
  name: `Fixture Product ${i}`,
  category_id: CATS[i % 4].id,
  image_url: null,
  transformation_description: 'Fixture transformation statement used only for layout testing of the marketplace card at different widths.',
  short_description: 'Fixture short description.',
  price_cents: 2900 + i * 1000,
  currency: 'usd',
  commission_type: i % 3 ? 'percentage' : 'fixed',
  commission_value: i % 3 ? 4000 : 1500,
  commission_display: '',
  estimated_commission_cents: i % 3 ? Math.floor((2900 + i * 1000) * 0.4) : 1500,
  featured: i < 6,
  is_sample: false,
  published_at: '2026-12-01T00:00:00Z',
});
const PRODUCTS = Array.from({ length: 10 }, (_, i) => product(i + 1));
const fullProduct = (p) => ({
  ...p, full_description: 'Fixture full description.\nSecond paragraph.', sales_page_url: `${BASE}/offer/${p.slug}`, checkout_configuration_id: null,
  status: 'published', marketing_headline: 'Fixture headline for promotion', cta_text: 'Buy now', target_audience: 'Fixture audience description.',
  benefits: ['Fixture benefit one', 'Fixture benefit two', 'Fixture benefit three'], rewardful_campaign_id: null, promo_description: 'Fixture promo description.',
  promo_image_url: null, affiliate_instructions: 'Fixture instructions.', approved_claims: ['Fixture approved claim'], email_templates: [{ subject: 'Fixture subject', body: 'Hello,\n\nFixture body {{link}}' }],
  social_captions: ['Fixture caption one {{link}}', 'Fixture caption two'], max_downloads: 5, access_days: null, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z',
  product_categories: { name: CATS[0].name },
});
const USER_ID = '11111111-1111-4111-8111-111111111111';
const AFF = { id: 'aaaaaaaa-0000-4000-8000-000000000001', user_id: 'p1', status: 'active', rewardful_affiliate_id: 'rw_fixture', rewardful_link_token: 'fixture', rewardful_campaign_id: 'camp', website_url: null, promo_channel: 'youtube', payout_setup_status: 'not_started', provisioning_status: 'provisioned', last_provision_error: null, application_date: '2026-12-01T00:00:00Z', approved_at: '2026-12-01T00:00:00Z' };
const ENROLL = PRODUCTS.slice(0, 3).map((p, i) => ({ id: `e${i}`, affiliate_id: AFF.id, product_id: p.id, enrollment_status: i === 2 ? 'paused' : 'active', referral_url: i === 2 ? null : `${BASE}/offer/${p.slug}?via=fixture`, rewardful_campaign_id: null, created_at: '2026-12-02T00:00:00Z', products: fullProduct(p) }));
const COMMISSIONS = ['pending', 'approved', 'scheduled', 'paid', 'reversed'].map((s, i) => ({ id: `cm${i}`, provider_commission_id: `com_fixture_${i}`, affiliate_id: AFF.id, order_id: null, product_id: PRODUCTS[i % 2].id, provider_payout_id: s === 'paid' || s === 'scheduled' ? `po_fixture_${i}` : null, amount_cents: 1200 + i * 100, currency: 'usd', status: s, provider_state: s, due_at: '2026-12-20T00:00:00Z', paid_at: s === 'paid' ? '2026-12-21T00:00:00Z' : null, voided_at: null, last_synced_at: '2026-12-08T00:00:00Z', products: { name: PRODUCTS[i % 2].name } }));

function supabaseFixture(url) {
  const u = new URL(url);
  const table = u.pathname.split('/').pop();
  const single = (v) => v;
  switch (table) {
    case 'product_categories': return CATS;
    case 'platform_settings': return [];
    case 'profiles': return single({ id: 'p1', auth_user_id: USER_ID, full_name: 'Fixture Affiliate', email: 'fixture@example.test', role: u.searchParams.get('__admin') ? 'admin' : globalThis.__role ?? 'affiliate' });
    case 'affiliates': return single(AFF);
    case 'products': {
      const slug = (u.searchParams.get('slug') ?? '').replace('eq.', '');
      const id = (u.searchParams.get('id') ?? '').replace('eq.', '');
      const hit = PRODUCTS.find((p) => p.slug === slug || p.id === id);
      if (hit) return fullProduct(hit);
      return PRODUCTS.map(fullProduct).map((p) => ({ ...p, status: 'published' }));
    }
    case 'affiliate_products': return u.searchParams.get('product_id') ? ENROLL[0] : ENROLL;
    case 'commission_snapshots': return COMMISSIONS;
    case 'referral_attributions': return [{ id: 'ra1', product_id: PRODUCTS[0].id, attribution_status: 'confirmed', created_at: '2026-12-05T00:00:00Z', products: { name: PRODUCTS[0].name } }];
    case 'sync_state': return { last_synced_at: '2026-12-08T00:00:00Z', last_status: 'ok', last_error: null };
    case 'product_assets': return [];
    case 'affiliate_product_performance': return [{ product_id: PRODUCTS[0].id, conversions: 1, refunded: 0 }];
    case 'admin_metrics': return { published_products: 10, registered_affiliates: 3, active_affiliates: 2, total_orders: 4, gross_sales_cents: 19600, refunds_cents: 0, affiliate_sales_cents: 4900, commission_liabilities_cents: 2000, paid_commissions_cents: 1500, commission_last_synced_at: '2026-12-08T00:00:00Z', top_products: [], top_affiliates: [], sales_by_category: [] };
    case 'audit_logs': return [{ id: 'l1', actor_user_id: USER_ID, action: 'update', resource_type: 'products', resource_id: PRODUCTS[0].id, metadata: {}, created_at: '2026-12-08T00:00:00Z' }];
    default: return [];
  }
}

async function stub(page, { role } = {}) {
  // Playwright matches the most recently registered route first: register the catch-all first.
  await page.route('**/api/**', (r) => r.fulfill({ json: {} }));
  await page.route('**/api/marketplace**', (r) => {
    const u = new URL(r.request().url());
    const featured = u.searchParams.get('featured');
    const items = featured ? PRODUCTS.filter((p) => p.featured) : PRODUCTS;
    return r.fulfill({ json: { items: items.slice(0, Number(u.searchParams.get('pageSize') ?? 24)), total: items.length, page: 1, pageSize: 24 } });
  });
  await page.route('**/api/download', (r) => r.fulfill({ json: { productName: 'Fixture Product 1', files: [{ id: 'f1', fileName: 'fixture.zip', size: 2048000 }], downloadsUsed: 1, maxDownloads: 5, expiresAt: null } }));
  await page.route('**/api/order-status**', (r) => r.fulfill({ json: { found: true, paymentStatus: 'paid', fulfillmentStatus: 'fulfilled', productName: 'Fixture Product 1' } }));
  await page.route('**/api/affiliate/onboard', (r) => r.fulfill({ json: { status: 'ready', enrollment: null } }));
  await page.route('http://supabase.test/**', (r) => {
    const url = r.request().url();
    if (url.includes('/auth/v1/')) return r.fulfill({ json: {} });
    globalThis.__role = role;
    const body = supabaseFixture(url);
    const wantsSingle = (r.request().headers()['accept'] ?? '').includes('vnd.pgrst.object');
    const out = wantsSingle ? (Array.isArray(body) ? body[0] ?? null : body) : Array.isArray(body) ? body : body;
    return r.fulfill({ json: out, headers: { 'content-range': '0-9/10' } });
  });
  // External brand assets are unreachable in CI; let fallbacks render.
  await page.route('https://www.nexusluma.com/**', (r) => r.abort());
  await page.route('https://r.wdfl.co/**', (r) => r.fulfill({ body: '', contentType: 'application/javascript' }));
}

async function signIn(context) {
  const exp = Math.floor(Date.now() / 1000) + 3600 * 24;
  const session = { access_token: 'fixture.jwt.token', refresh_token: 'fixture', expires_in: 86400, expires_at: exp, token_type: 'bearer', user: { id: USER_ID, email: 'fixture@example.test', aud: 'authenticated', role: 'authenticated', user_metadata: {}, app_metadata: {} } };
  await context.addInitScript((s) => localStorage.setItem('sb-supabase-auth-token', JSON.stringify(s)), session);
}

const ROUTES = [
  { path: '/', name: 'home' },
  { path: '/marketplace', name: 'marketplace' },
  { path: '/marketplace/fixture-product-1', name: 'product-detail' },
  { path: '/affiliate/signup?product=00000000-0000-4000-8000-000000000001', name: 'signup' },
  { path: '/affiliate/login', name: 'login' },
  { path: '/dashboard', name: 'dashboard', auth: 'affiliate' },
  { path: '/dashboard/my-products', name: 'my-products', auth: 'affiliate' },
  { path: '/dashboard/product/00000000-0000-4000-8000-000000000001', name: 'promotion-center', auth: 'affiliate' },
  { path: '/dashboard/commissions', name: 'commissions', auth: 'affiliate' },
  { path: '/admin', name: 'admin', auth: 'admin' },
  { path: '/admin/products/new', name: 'admin-add-product', auth: 'admin' },
  { path: '/dashboard/analytics', name: 'analytics', auth: 'affiliate' },
  { path: '/dashboard/profile', name: 'profile', auth: 'affiliate' },
  { path: '/dashboard/resources', name: 'resources', auth: 'affiliate' },
  { path: '/admin/products', name: 'admin-products', auth: 'admin' },
  { path: '/admin/commissions', name: 'admin-commissions', auth: 'admin' },
  { path: '/admin/settings', name: 'admin-settings', auth: 'admin' },
  { path: '/offer/fixture-product-1', name: 'sales-page' },
  { path: '/contact', name: 'contact' },
  { path: '/affiliate-agreement', name: 'legal' },
  { path: '/checkout/success?session_id=cs_test_fixture', name: 'checkout-success' },
  { path: '/order/00000000-0000-4000-8000-000000000001/download?token=fixture', name: 'download' },
];

const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { stdio: 'pipe' });
await new Promise((res) => setTimeout(res, 2500));
const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox', '--no-proxy-server'] });
const failures = [];
try {
  for (const route of ROUTES) {
    for (const width of WIDTHS) {
      const context = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 1 });
      if (route.auth) await signIn(context);
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (m) => m.type() === 'error' && !/Failed to load resource|ERR_FAILED|net::/.test(m.text()) && errors.push(m.text()));
      await stub(page, { role: route.auth });
      await page.goto(BASE + route.path, { waitUntil: 'networkidle' });
      await page.waitForTimeout(600);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (overflow > 1) failures.push(`${route.name}@${width}: horizontal overflow ${overflow}px`);
      if (errors.length) failures.push(`${route.name}@${width}: console errors: ${errors.join(' | ').slice(0, 300)}`);
      await page.screenshot({ path: `${OUT}/${route.name}-${width}.png`, fullPage: route.name === 'home' && width !== 375 ? false : false });
      if (route.name === 'home' && width === 1440) await page.screenshot({ path: `${OUT}/home-full-1440.png`, fullPage: true });
      if (route.name === 'home' && width === 375) {
        await page.screenshot({ path: `${OUT}/home-full-375.png`, fullPage: true });
        await page.getByRole('button', { name: 'Open menu' }).click();
        const drawerVisible = await page.getByRole('dialog', { name: 'Site menu' }).isVisible();
        if (!drawerVisible) failures.push('home@375: mobile drawer did not open');
        await page.screenshot({ path: `${OUT}/home-drawer-375.png` });
        await page.keyboard.press('Escape');
        if (await page.getByRole('dialog', { name: 'Site menu' }).count()) failures.push('home@375: Escape did not close drawer');
      }
      if (route.name === 'home' && width === 1024) {
        const btn = page.getByRole('button', { name: 'Can I promote multiple products?' });
        await btn.click();
        if ((await btn.getAttribute('aria-expanded')) !== 'true') failures.push('home: FAQ accordion did not expand');
      }
      await context.close();
    }
  }
} finally {
  await browser.close();
  server.kill();
}
if (failures.length) {
  console.error('UI SMOKE FAILURES:\n' + failures.map((f) => ` - ${f}`).join('\n'));
  process.exit(1);
}
console.log(`UI smoke passed: ${ROUTES.length} routes × ${WIDTHS.length} widths, no horizontal overflow, no console errors. Screenshots in ${OUT}/`);
