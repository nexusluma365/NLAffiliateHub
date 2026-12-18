// Browser test of the one-page "Add a product" flow (/admin/products/new) in real Chrome.
// Supabase, the hub API and R2 are simulated with request routing; the page code is the real build.
// Run:  VITE_SUPABASE_URL=http://supabase.test VITE_SUPABASE_ANON_KEY=test npx vite build
//       CHROME_PATH=… node scripts/quick-product-flow.mjs
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';

const PORT = 4181;
const BASE = `http://localhost:${PORT}`;
const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const OUT = 'ui-report';
mkdirSync(OUT, { recursive: true });
const USER_ID = '11111111-1111-4111-8111-111111111111';
const PRODUCT_ID = '22222222-2222-4222-8222-222222222222';
const CATS = [{ id: '33333333-3333-4333-8333-333333333333', name: 'Personal Finance', slug: 'personal-finance', description: null }];

const failures = [];
const expect = (ok, msg) => { if (!ok) failures.push(msg); };

/** One simulated backend per scenario; records every write so the test can assert on them. */
function backend({ publishOk = true, firstSlugTaken = false, failFileOnce = false } = {}) {
  const log = [];
  let productInserts = 0;
  let filePuts = 0;
  return {
    log,
    async install(page) {
      await page.route('**/api/**', (r) => r.fulfill({ json: {} }));
      await page.route('**/api/admin/uploads', async (r) => {
        const body = JSON.parse(r.request().postData() ?? '{}');
        log.push(`presign:${body.assetType}:${body.mimeType}`);
        return r.fulfill({ json: { uploadUrl: `http://storage.test/${body.assetType}/${encodeURIComponent(body.fileName)}?X-Amz-Signature=x`, storageKey: `products/${PRODUCT_ID}/${body.fileName}`, headers: { 'Content-Type': body.mimeType } } });
      });
      await page.route('**/api/admin/uploads/complete', async (r) => {
        const body = JSON.parse(r.request().postData() ?? '{}');
        log.push(`complete:${body.assetType}`);
        return r.fulfill({ json: { publicUrl: body.assetType === 'product_image' ? 'https://assets.example.test/cover.png' : null } });
      });
      await page.route('**/api/admin/publish', async (r) => {
        log.push('publish');
        return publishOk
          ? r.fulfill({ json: { published: true, checks: [{ key: 'checkout', ok: true, message: 'ok' }] } })
          : r.fulfill({ json: { published: false, checks: [{ key: 'checkout', ok: false, message: 'Stripe is not reachable with the configured key.' }] } });
      });
      const cors = { 'Access-Control-Allow-Origin': BASE, 'Access-Control-Allow-Methods': 'PUT', 'Access-Control-Allow-Headers': 'content-type' };
      await page.route('http://storage.test/**', (r) => {
        if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
        const kind = new URL(r.request().url()).pathname.split('/')[1];
        if (kind === 'deliverable') {
          filePuts++;
          if (failFileOnce && filePuts === 1) { log.push('put:deliverable:FAILED'); return r.fulfill({ status: 500, headers: cors, body: '' }); }
        }
        log.push(`put:${kind}:${r.request().headers()['content-type']}`);
        return r.fulfill({ status: 200, headers: cors, body: '' });
      });
      await page.route('http://supabase.test/**', (r) => {
        const req = r.request();
        const u = new URL(req.url());
        if (u.pathname.includes('/auth/v1/')) return r.fulfill({ json: {} });
        const table = u.pathname.split('/').pop();
        const method = req.method();
        if (method !== 'GET' && method !== 'HEAD') {
          const body = req.postData() ? JSON.parse(req.postData()) : null;
          log.push(`${method}:${table}${table === 'products' && body?.slug ? `:${body.slug}` : ''}${table === 'products' && body?.status ? `:status=${body.status}` : ''}${table === 'products' && body?.image_url ? ':image' : ''}${table === 'approved_domains' ? `:${body?.domain}` : ''}`);
          if (table === 'products' && method === 'POST') {
            productInserts++;
            if (firstSlugTaken && productInserts === 1) return r.fulfill({ status: 409, json: { code: '23505', message: 'duplicate key value violates unique constraint "products_slug_key"', details: null, hint: null } });
            return r.fulfill({ status: 201, json: { id: PRODUCT_ID, slug: body.slug } });
          }
          return r.fulfill({ status: 201, json: [] });
        }
        switch (table) {
          case 'profiles': return r.fulfill({ json: { id: 'p1', auth_user_id: USER_ID, full_name: 'Admin', email: 'admin@example.test', role: 'admin' } });
          case 'affiliates': return r.fulfill({ json: [] });
          case 'product_categories': return r.fulfill({ json: CATS });
          default: return r.fulfill({ json: [] });
        }
      });
    },
  };
}

async function newPage(browser, width = 1280) {
  const context = await browser.newContext({ viewport: { width, height: 1000 } });
  const exp = Math.floor(Date.now() / 1000) + 86400;
  await context.addInitScript((s) => localStorage.setItem('sb-supabase-auth-token', JSON.stringify(s)), {
    access_token: 'fixture.jwt.token', refresh_token: 'fixture', expires_in: 86400, expires_at: exp, token_type: 'bearer',
    user: { id: USER_ID, email: 'admin@example.test', aud: 'authenticated', role: 'authenticated', user_metadata: {}, app_metadata: {} },
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && !/Failed to load resource|ERR_FAILED|net::/.test(m.text()) && errors.push(m.text()));
  return { context, page, errors };
}

const COVER = { name: 'cover.png', mimeType: 'image/png', buffer: Buffer.alloc(40_000, 1) };
const PDF = { name: 'Smart Credit Playbook.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(3_000_000, 2) };

async function fill(page, { salesPage = 'https://smartcreditmethod.com/offer' } = {}) {
  await page.getByLabel('Product name').fill('Smart Credit DIY Playbook');
  await page.getByLabel('What does the customer get?').fill('A step-by-step playbook to dispute errors and rebuild your credit score.');
  await page.getByLabel('Cover image').setInputFiles(COVER);
  await page.getByLabel('Price (USD)').fill('97');
  await page.getByLabel('Affiliate commission (%)').fill('50');
  await page.getByLabel('The file customers receive after paying').setInputFiles(PDF);
  if (salesPage) await page.getByLabel('Sales page address').fill(salesPage);
  else await page.getByText('Create a simple page for me').click();
  await page.getByLabel(/I own this product/).check();
}

const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { stdio: 'pipe' });
await new Promise((res) => setTimeout(res, 2500));
const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox', '--no-proxy-server'] });
try {
  // 1. Validation: nothing is written when required fields are missing.
  {
    const b = backend();
    const { context, page, errors } = await newPage(browser);
    await b.install(page);
    await page.goto(`${BASE}/admin/products/new`, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'Create product & get payment link' }).click();
    await page.waitForTimeout(300);
    const alerts = await page.getByRole('alert').allTextContents();
    expect(alerts.some((t) => t.includes('Enter the product name')), 'validation: missing name error not shown');
    expect(alerts.some((t) => t.includes('Choose the file customers receive')), 'validation: missing file error not shown');
    expect(b.log.length === 0, `validation: writes happened on an invalid form: ${b.log.join(', ')}`);
    await page.getByLabel('Price (USD)').fill('97');
    await page.getByLabel('Affiliate commission (%)').fill('50');
    expect((await page.getByRole('status').first().textContent())?.includes('$48.50'), 'preview: "Affiliates earn $48.50" not shown for $97 at 50%');
    const after = await page.getByRole('alert').allTextContents();
    expect(!after.some((t) => t.includes('Enter a price')), 'validation: price error still shown after entering a valid price');
    expect(after.some((t) => t.includes('Enter the product name')), 'validation: untouched field lost its error');
    await page.screenshot({ path: `${OUT}/quick-product-validation-1280.png`, fullPage: true });
    expect(errors.length === 0, `validation: console errors: ${errors.join(' | ')}`);
    await context.close();
  }

  // 2. Happy path, own sales page, slug already taken → "-2"; then the payment link screen.
  {
    const b = backend({ firstSlugTaken: true });
    const { context, page, errors } = await newPage(browser);
    await b.install(page);
    await page.goto(`${BASE}/admin/products/new`, { waitUntil: 'networkidle' });
    await fill(page);
    await page.getByRole('button', { name: 'Create product & get payment link' }).click();
    await page.getByRole('heading', { name: 'Your payment link' }).waitFor({ timeout: 10_000 });
    const link = await page.getByRole('textbox', { name: 'Payment link' }).inputValue();
    expect(link === `${BASE}/pay/smart-credit-diy-playbook-2`, `happy: payment link was ${link}`);
    const L = b.log.join(' | ');
    for (const want of ['POST:products:smart-credit-diy-playbook', 'POST:products:smart-credit-diy-playbook-2', 'POST:product_licenses', 'POST:approved_domains:smartcreditmethod.com',
      'presign:product_image:image/png', 'put:product_image:image/png', 'complete:product_image', 'PATCH:products:image',
      'presign:deliverable:application/pdf', 'put:deliverable:application/pdf', 'complete:deliverable', 'PATCH:products:status=ready_for_review', 'publish']) {
      expect(L.includes(want), `happy: expected step "${want}" — log: ${L}`);
    }
    expect(L.indexOf('complete:deliverable') < L.indexOf('publish'), 'happy: published before the file upload finished');
    expect(await page.getByText('Paste the payment link into every Buy Now button').isVisible(), 'happy: install reminder not shown');
    expect(await page.getByText('https://smartcreditmethod.com/offer').first().isVisible(), 'happy: sales page address not shown in reminder');
    await page.screenshot({ path: `${OUT}/quick-product-success-1280.png`, fullPage: true });
    expect(errors.length === 0, `happy: console errors: ${errors.join(' | ')}`);
    await context.close();
  }

  // 3. Server refuses to publish → reasons shown; retry updates (no second product) and skips finished uploads.
  {
    const b = backend({ publishOk: false });
    const { context, page, errors } = await newPage(browser);
    await b.install(page);
    await page.goto(`${BASE}/admin/products/new`, { waitUntil: 'networkidle' });
    await fill(page, { salesPage: null });
    await page.getByRole('button', { name: 'Create product & get payment link' }).click();
    await page.getByText('Saved as a draft. Before the payment link can go live:').waitFor({ timeout: 10_000 });
    expect(await page.getByText('Stripe is not reachable with the configured key.').isVisible(), 'refused: failing check message not shown');
    expect(!b.log.some((l) => l.startsWith('POST:approved_domains')), 'refused: hosted page should not approve any domain');
    await page.screenshot({ path: `${OUT}/quick-product-refused-1280.png`, fullPage: true });
    const before = b.log.length;
    await page.getByRole('button', { name: 'Try again' }).click();
    await page.getByText('Saved as a draft. Before the payment link can go live:').waitFor({ timeout: 10_000 });
    const retry = b.log.slice(before);
    expect(!retry.some((l) => l.startsWith('POST:products')), `refused/retry: created a second product: ${retry.join(', ')}`);
    expect(retry.some((l) => l.startsWith('PATCH:products')), 'refused/retry: product was not updated');
    expect(!retry.some((l) => l.startsWith('put:')), `refused/retry: re-uploaded finished files: ${retry.join(', ')}`);
    expect(retry.includes('publish'), 'refused/retry: did not try to publish again');
    expect(errors.length === 0, `refused: console errors: ${errors.join(' | ')}`);
    await context.close();
  }

  // 4. Storage rejects the product file once → clear error; retry uploads only the file and publishes.
  {
    const b = backend({ failFileOnce: true });
    const { context, page, errors } = await newPage(browser, 390);
    await b.install(page);
    await page.goto(`${BASE}/admin/products/new`, { waitUntil: 'networkidle' });
    await fill(page);
    await page.getByRole('button', { name: 'Create product & get payment link' }).click();
    await page.getByText('Storage rejected the upload (HTTP 500).').waitFor({ timeout: 10_000 });
    await page.screenshot({ path: `${OUT}/quick-product-upload-error-390.png`, fullPage: true });
    const before = b.log.length;
    await page.getByRole('button', { name: 'Try again' }).click();
    await page.getByRole('heading', { name: 'Your payment link' }).waitFor({ timeout: 10_000 });
    const retry = b.log.slice(before);
    expect(!retry.some((l) => l.startsWith('POST:products')), `upload-error/retry: created a second product: ${retry.join(', ')}`);
    expect(!retry.includes('put:product_image:image/png'), 'upload-error/retry: re-uploaded the cover image');
    expect(retry.includes('put:deliverable:application/pdf'), 'upload-error/retry: product file not re-uploaded');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow <= 1, `upload-error@390: horizontal overflow ${overflow}px`);
    await page.screenshot({ path: `${OUT}/quick-product-success-390.png`, fullPage: true });
    expect(errors.length === 0, `upload-error: console errors: ${errors.join(' | ')}`);
    await context.close();
  }
} finally {
  await browser.close();
  server.kill();
}
if (failures.length) {
  console.error('QUICK PRODUCT FLOW FAILURES:\n' + failures.map((f) => ` - ${f}`).join('\n'));
  process.exit(1);
}
console.log('Quick product flow passed: validation, happy path (slug retry, both uploads, publish), refused publish + retry, upload failure + retry, mobile layout.');
