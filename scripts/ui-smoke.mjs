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
  benefits: ['Fixture benefit one', 'Fixture benefit two', 'Fixture benefit three'], promo_description: 'Fixture promo description.',
  promo_image_url: null, affiliate_instructions: 'Fixture instructions.', approved_claims: ['Fixture approved claim'], email_templates: [{ subject: 'Fixture subject', body: 'Hello,\n\nFixture body {{link}}' }],
  social_captions: ['Fixture caption one {{link}}', 'Fixture caption two'], max_downloads: 5, access_days: null, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z',
  product_categories: { name: CATS[0].name },
});
const USER_ID = '11111111-1111-4111-8111-111111111111';
const AFF = { id: 'aaaaaaaa-0000-4000-8000-000000000001', user_id: 'p1', public_id: 'NL-AF-001001', status: 'active', status_reason: null, website_url: null, promo_channel: 'youtube', payout_method: 'none', payout_email: null, stripe_connect_account_id: null, stripe_payouts_enabled: false, application_date: '2026-12-01T00:00:00Z', approved_at: '2026-12-01T00:00:00Z' };
const ENROLL = PRODUCTS.slice(0, 3).map((p, i) => ({ id: `e${i}`, affiliate_id: AFF.id, product_id: p.id, enrollment_status: i === 2 ? 'removed' : 'active', referral_url: `${BASE}/go/${p.slug}?ref=${AFF.public_id}`, selected_at: '2026-12-02T00:00:00Z', removed_at: i === 2 ? '2026-12-04T00:00:00Z' : null, created_at: '2026-12-02T00:00:00Z', products: fullProduct(p) }));
const COMMISSIONS = ['pending', 'approved', 'scheduled', 'paid', 'reversed'].map((s, i) => ({ id: `cm${i}`, order_id: `o${i}`, affiliate_id: AFF.id, product_id: PRODUCTS[i % 2].id, basis_cents: 4900, commission_type: 'percentage', commission_value: 4000, original_amount_cents: 1960, amount_cents: s === 'reversed' ? 0 : 1960, currency: 'usd', status: s, hold_until: '2026-12-20T00:00:00Z', hold_reason: null, approved_at: null, paid_at: s === 'paid' ? '2026-12-21T00:00:00Z' : null, reversed_at: s === 'reversed' ? '2026-12-10T00:00:00Z' : null, reversal_reason: null, payout_id: null, created_at: '2026-12-05T00:00:00Z', products: { name: PRODUCTS[i % 2].name } }));
const STATS = {
  totals: { clicks: 120, unique_clicks: 80, orders: 5, refunded_orders: 1, gross_sales_cents: 19600, pending_cents: 1960, approved_cents: 1960, scheduled_cents: 1960, paid_cents: 1960, reversed_cents: 1960, available_cents: 1960, lifetime_cents: 7840 },
  products: PRODUCTS.slice(0, 2).map((p) => ({ product_id: p.id, name: p.name, slug: p.slug, selected: true, clicks: 60, unique_clicks: 40, orders: 2, sales_cents: 9800, commission_cents: 3920 })),
  daily: Array.from({ length: 30 }, (_, i) => ({ day: new Date(Date.UTC(2026, 10, 9 + i)).toISOString().slice(0, 10), clicks: i % 7, unique_clicks: i % 5, orders: i % 9 === 0 ? 1 : 0, commission_cents: i % 9 === 0 ? 1960 : 0 })),
  recent_clicks: [{ id: 'k1', product_name: PRODUCTS[0].name, product_id: PRODUCTS[0].id, created_at: '2026-12-08T00:00:00Z', device: 'mobile', is_unique: true, eligible: true, referrer_host: 'youtube.com' }],
};
const METRICS = { published_products: 10, registered_affiliates: 3, active_affiliates: 2, total_orders: 4, affiliate_orders: 2, affiliate_sales_cents: 4900, gross_sales_cents: 19600, discounts_cents: 0, taxes_cents: 0, stripe_fees_cents: 600, orders_missing_fee_data: 0, refunds_cents: 0, chargebacks_cents: 0, dispute_fees_cents: 0, commissions_earned_cents: 2000, commissions_reversed_cents: 0, commission_pending_cents: 1000, commission_approved_cents: 1000, commission_scheduled_cents: 0, payouts_completed_cents: 1500, commission_liabilities_cents: 2000, net_revenue_cents: 17000, top_products: [], top_affiliates: [], sales_by_category: [] };

function supabaseFixture(url) {
  const u = new URL(url);
  const table = u.pathname.split('/').pop();
  const single = (v) => v;
  switch (table) {
    case 'product_categories': return CATS;
    case 'platform_settings': return [];
    case 'profiles': return single({ id: 'p1', auth_user_id: USER_ID, full_name: 'Fixture Affiliate', email: 'fixture@example.test', role: u.searchParams.get('__admin') ? 'admin' : globalThis.__role ?? 'affiliate' });
    case 'affiliates': return [{ ...AFF, profiles: { full_name: 'Fixture Affiliate', email: 'fixture@example.test' } }];
    case 'products': {
      const slug = (u.searchParams.get('slug') ?? '').replace('eq.', '');
      const id = (u.searchParams.get('id') ?? '').replace('eq.', '');
      const hit = PRODUCTS.find((p) => p.slug === slug || p.id === id);
      if (hit) return fullProduct(hit);
      return PRODUCTS.map(fullProduct).map((p) => ({ ...p, status: 'published' }));
    }
    case 'affiliate_products': return u.searchParams.get('product_id') ? ENROLL[0] : ENROLL;
    case 'commissions': return COMMISSIONS;
    case 'payouts': return [];
    case 'program_settings': return { id: true, attribution_window_days: 30, commission_hold_days: 30, max_products_per_affiliate: 2, payout_minimum_cents: 2500, require_commission_review: false };
    case 'affiliate_dashboard_stats': return STATS;
    case 'admin_affiliate_summary': return [];
    case 'admin_payout_balances': return [];
    case 'approved_domains': return [{ domain: 'smartcreditmethod.com', note: null, created_at: '2026-12-09T00:00:00Z' }];
    case 'product_licenses': return null;
    case 'sync_state': return { last_synced_at: '2026-12-08T00:00:00Z', last_status: 'ok', last_error: null };
    case 'product_assets': return [];
    case 'admin_metrics': return METRICS;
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
  await page.route('**/api/order-status**', (r) => r.fulfill({ json: { found: true, paymentStatus: 'paid', fulfillmentStatus: 'fulfilled', productName: 'Fixture Product 1', orderId: 'cccccccc-0000-4000-8000-000000000001' } }));
  await page.route('**/api/affiliate/onboard', (r) => r.fulfill({ json: { status: 'ready', affiliateId: AFF.id, publicId: AFF.public_id, enrollment: null } }));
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
  { path: '/dashboard/earnings', name: 'sales-earnings', auth: 'affiliate' },
  { path: '/admin', name: 'admin', auth: 'admin' },
  { path: '/admin/products/new', name: 'admin-add-product', auth: 'admin' },
  { path: '/dashboard/settings', name: 'account-settings', auth: 'affiliate' },
  { path: '/admin/sales-pages', name: 'admin-sales-pages', auth: 'admin' },
  { path: '/admin/customers', name: 'admin-customers', auth: 'admin' },
  { path: '/admin/integrations', name: 'admin-integrations', auth: 'admin' },
  { path: '/admin/products', name: 'admin-products', auth: 'admin' },
  { path: '/admin/commissions', name: 'admin-commissions', auth: 'admin' },
  { path: '/admin/settings', name: 'admin-settings', auth: 'admin' },
  { path: '/offer/fixture-product-1', name: 'sales-page' },
  { path: '/contact', name: 'contact' },
  { path: '/affiliate-agreement', name: 'legal' },
  { path: '/checkout/success?session_id=cs_test_fixture', name: 'checkout-success' },
  { path: '/order/00000000-0000-4000-8000-000000000001/download?token=fixture', name: 'download' },
  { path: '/order/recover', name: 'recover-downloads' },
  { path: '/access?t=fixture-access-token-0123456789', name: 'access-download' },
  { path: '/checkout/unavailable?product=fixture-product-1&reason=not_found', name: 'checkout-unavailable' },
  { path: '/admin/products/00000000-0000-4000-8000-000000000001/edit?step=4', name: 'admin-sales-integration', auth: 'admin' },
  { path: '/dashboard/payouts', name: 'legacy-payouts-redirect', auth: 'affiliate' },
  { path: '/admin/payouts', name: 'admin-payouts', auth: 'admin' },
  { path: '/admin/orders', name: 'admin-orders', auth: 'admin' },
  { path: '/admin/affiliates', name: 'admin-affiliates', auth: 'admin' },
  { path: '/admin/login', name: 'admin-login' },
  { path: '/affiliate/forgot-password', name: 'forgot-password' },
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
      if (route.name === 'home' && width === 1440) {
        await page.keyboard.press(process.platform === 'darwin' ? 'Meta+a' : 'Control+a');
        await page.waitForTimeout(300);
        if (!page.url().includes('/admin/login')) failures.push(`home: admin shortcut did not open /admin/login (at ${page.url()})`);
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
