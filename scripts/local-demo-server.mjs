// Local DEMO backend — for running the full UI on a laptop without Supabase/Stripe/Rewardful/R2/Resend.
// It imitates the Supabase REST + Auth endpoints the browser uses, and the /api/* Netlify functions,
// with clearly-labelled DEMO data held in memory (reset on restart). Nothing is charged, emailed or stored.
//
// Sign in with any email/password. An email containing "admin" gets the admin role; anything else is an affiliate.
//
// Usage: node scripts/local-demo-server.mjs            (port from DEMO_API_PORT, default 5481)
import { createServer } from 'node:http';

const PORT = Number(process.env.DEMO_API_PORT ?? 5481);
const APP = process.env.DEMO_APP_URL ?? 'http://localhost:5480';

// ---------------------------------------------------------------- demo data
const cat = (id, name) => ({ id, name, slug: name.toLowerCase().replace(/\W+/g, '-'), description: null });
const CATS = [
  cat('10000000-0000-4000-8000-000000000001', 'Business'),
  cat('10000000-0000-4000-8000-000000000002', 'Artificial Intelligence'),
  cat('10000000-0000-4000-8000-000000000003', 'Personal Finance'),
  cat('10000000-0000-4000-8000-000000000004', 'Marketing'),
];
const NAMES = [
  'AI Content Engine', 'Freelancer Pricing Playbook', 'Budget Reset Workbook', 'Email Funnel Blueprint',
  'Prompt Library Pro', 'Solo Founder OS', 'Debt-Free Roadmap', 'Social Growth Toolkit',
  'Automation Starter Kit', 'Offer Design Masterclass', 'Side-Income Planner', 'Launch Week Checklist',
];
const product = (i) => {
  const price = 2900 + i * 1000;
  const pct = i % 3 !== 0;
  return {
    id: `00000000-0000-4000-8000-0000000000${String(i).padStart(2, '0')}`,
    slug: `demo-${NAMES[i - 1].toLowerCase().replace(/\W+/g, '-')}`,
    name: `${NAMES[i - 1]} (Demo)`,
    category_id: CATS[i % 4].id,
    image_url: null,
    transformation_description: 'Demo listing: shows how a product transformation statement appears to affiliates and customers.',
    short_description: 'Demo short description for local preview.',
    price_cents: price,
    currency: 'usd',
    commission_type: pct ? 'percentage' : 'fixed',
    commission_value: pct ? 4000 : 1500,
    commission_display: '',
    estimated_commission_cents: pct ? Math.floor(price * 0.4) : 1500,
    featured: i <= 6,
    is_sample: false,
    published_at: new Date(Date.UTC(2026, 11, i)).toISOString(),
    sales_page_url: `${APP}/offer/demo-${NAMES[i - 1].toLowerCase().replace(/\W+/g, '-')}`,
  };
};
const PRODUCTS = Array.from({ length: NAMES.length }, (_, i) => product(i + 1));
const fullProduct = (p) => ({
  ...p,
  full_description: 'This is a local demo listing.\nConnect Supabase to see real products.',
  sales_page_url: `${APP}/offer/${p.slug}`,
  checkout_configuration_id: null,
  status: 'published',
  marketing_headline: `Promote ${p.name}`,
  cta_text: 'Buy now',
  target_audience: 'Demo audience description.',
  benefits: ['Demo benefit one', 'Demo benefit two', 'Demo benefit three'],
  rewardful_campaign_id: null,
  promo_description: 'Demo promo description.',
  promo_image_url: null,
  affiliate_instructions: 'Demo instructions for affiliates.',
  approved_claims: ['Demo approved claim'],
  email_templates: [{ subject: 'Have you seen this?', body: 'Hello,\n\nI think you would like this: {{link}}' }],
  social_captions: ['Check this out {{link}}', 'A tool I recommend'],
  max_downloads: 5,
  access_days: null,
  created_at: p.published_at,
  updated_at: p.published_at,
  product_categories: { name: CATS.find((c) => c.id === p.category_id)?.name },
});

const AFF = {
  id: 'aaaaaaaa-0000-4000-8000-000000000001', user_id: 'p-affiliate', status: 'active', rewardful_affiliate_id: 'rw_demo',
  rewardful_link_token: 'demo', rewardful_campaign_id: 'camp', website_url: null, promo_channel: 'youtube',
  payout_setup_status: 'not_started', provisioning_status: 'provisioned', last_provision_error: null,
  application_date: '2026-12-01T00:00:00Z', approved_at: '2026-12-01T00:00:00Z',
};
const enroll = (p, i, status = 'active') => ({
  id: `e${i}`, affiliate_id: AFF.id, product_id: p.id, enrollment_status: status,
  referral_url: status === 'active' ? `${APP}/offer/${p.slug}?via=demo` : null,
  rewardful_campaign_id: null, created_at: '2026-12-02T00:00:00Z', products: fullProduct(p),
});
const ENROLL = PRODUCTS.slice(0, 3).map((p, i) => enroll(p, i, i === 2 ? 'paused' : 'active'));
const COMMISSIONS = ['pending', 'approved', 'scheduled', 'paid', 'reversed'].map((s, i) => ({
  id: `cm${i}`, provider_commission_id: `com_demo_${i}`, affiliate_id: AFF.id, order_id: null, product_id: PRODUCTS[i % 2].id,
  provider_payout_id: s === 'paid' || s === 'scheduled' ? `po_demo_${i}` : null, amount_cents: 1200 + i * 100, currency: 'usd',
  status: s, provider_state: s, due_at: '2026-12-20T00:00:00Z', paid_at: s === 'paid' ? '2026-12-21T00:00:00Z' : null,
  voided_at: null, last_synced_at: '2026-12-08T00:00:00Z', products: { name: PRODUCTS[i % 2].name, commission_type: PRODUCTS[i % 2].commission_type, commission_value: PRODUCTS[i % 2].commission_value },
  order_id: `order-${i}`, provider_created_at: new Date(Date.now() - (i * 9 + 2) * 86400000).toISOString(),
}));
const SALES = [
  { id: 'ra0', order_id: 'order-new', product_id: PRODUCTS[0].id, attribution_status: 'submitted', attribution_source: 'checkout_candidate', sale_amount_cents: PRODUCTS[0].price_cents, currency: 'usd', created_at: new Date(Date.now() - 3600000).toISOString(), confirmed_at: null, products: { name: PRODUCTS[0].name } },
  ...COMMISSIONS.map((c, i) => ({ id: `ra${i + 1}`, order_id: c.order_id, product_id: c.product_id, attribution_status: c.status === 'reversed' ? 'reversed' : 'confirmed', attribution_source: 'rewardful', sale_amount_cents: PRODUCTS[i % 2].price_cents, currency: 'usd', created_at: c.provider_created_at, confirmed_at: c.provider_created_at, products: { name: PRODUCTS[i % 2].name } })),
];
const NOTIFICATIONS = [
  { id: 'n1', kind: 'sale_detected', title: 'Sale detected — commission verification pending', body: `A customer bought ${PRODUCTS[0].name} through your link. Your commission appears as soon as Rewardful confirms it.`, product_id: PRODUCTS[0].id, created_at: new Date(Date.now() - 3600000).toISOString(), read_at: null },
  { id: 'n2', kind: 'commission_paid', title: 'Commission paid', body: 'Your $15.00 commission was paid by the payout provider.', product_id: PRODUCTS[1].id, created_at: '2026-12-01T00:00:00Z', read_at: '2026-12-01T00:00:00Z' },
];
const ALERTS = [
  { id: 'al1', dedupe_key: 'sync:stale', severity: 'critical', category: 'scheduler', title: 'Commission reconciliation is not running (demo)', message: 'No successful Rewardful sync has been recorded yet.', recommended_action: 'Connect Rewardful and check that scheduled functions are enabled in Netlify.', product_id: null, order_id: null, status: 'open', occurrences: 3, first_seen_at: '2026-12-08T08:00:00Z', last_seen_at: new Date().toISOString(), resolved_at: null, products: null },
  { id: 'al2', dedupe_key: `product:${PRODUCTS[0].id}:license`, severity: 'warning', category: 'licensing', title: 'License documentation missing or unverified (demo)', message: `"${PRODUCTS[0].name}" is published but its license has no document on file.`, recommended_action: 'Upload the license document and mark the license verified.', product_id: PRODUCTS[0].id, order_id: null, status: 'open', occurrences: 1, first_seen_at: '2026-12-08T08:00:00Z', last_seen_at: '2026-12-08T09:00:00Z', resolved_at: null, products: { name: PRODUCTS[0].name } },
];

// ---------------------------------------------------------------- auth (fake JWTs)
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
function makeSession(email) {
  const role = /admin/i.test(email) ? 'admin' : 'affiliate';
  const id = role === 'admin' ? '22222222-2222-4222-8222-222222222222' : '11111111-1111-4111-8111-111111111111';
  const exp = Math.floor(Date.now() / 1000) + 86400;
  const user = { id, email, aud: 'authenticated', role: 'authenticated', email_confirmed_at: new Date().toISOString(), user_metadata: { demo_role: role }, app_metadata: {}, created_at: new Date().toISOString() };
  const access_token = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: id, email, role: 'authenticated', demo_role: role, exp, aud: 'authenticated' })}.demo`;
  return { access_token, refresh_token: b64({ email }), token_type: 'bearer', expires_in: 86400, expires_at: exp, user };
}
function caller(req) {
  const tok = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
  try {
    const p = JSON.parse(Buffer.from(tok.split('.')[1] ?? '', 'base64url').toString());
    return p.sub ? { id: p.sub, email: p.email, role: p.demo_role } : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- Supabase REST imitation
const eq = (u, k) => (u.searchParams.get(k) ?? '').replace(/^eq\./, '');
function rest(table, u, who) {
  switch (table) {
    case 'product_categories': return CATS;
    case 'platform_settings': return [];
    case 'profiles':
      return who ? { id: `p-${who.role}`, auth_user_id: who.id, full_name: who.role === 'admin' ? 'Demo Admin' : 'Demo Affiliate', email: who.email, role: who.role } : null;
    case 'affiliates': return who?.role === 'affiliate' ? AFF : null;
    case 'products': {
      const hit = PRODUCTS.find((p) => p.slug === eq(u, 'slug') || p.id === eq(u, 'id'));
      return hit ? fullProduct(hit) : PRODUCTS.map(fullProduct);
    }
    case 'affiliate_products': {
      const pid = eq(u, 'product_id');
      if (!pid) return ENROLL;
      const p = PRODUCTS.find((x) => x.id === pid);
      return ENROLL.find((e) => e.product_id === pid) ?? (p ? enroll(p, pid) : null);
    }
    case 'commission_snapshots': {
      const pid = eq(u, 'product_id');
      return pid ? COMMISSIONS.filter((c) => c.product_id === pid) : COMMISSIONS;
    }
    case 'referral_attributions': {
      const pid = eq(u, 'product_id');
      return pid ? SALES.filter((s) => s.product_id === pid) : SALES;
    }
    case 'affiliate_notifications': return NOTIFICATIONS;
    case 'system_alerts': return ALERTS.filter((a) => a.status === (eq(u, 'status') || 'open'));
    case 'mark_notifications_read': NOTIFICATIONS.forEach((n) => (n.read_at ??= new Date().toISOString())); return null;
    case 'sync_state': return { last_synced_at: '2026-12-08T00:00:00Z', last_status: 'ok', last_error: null };
    case 'affiliate_product_performance': return [{ product_id: PRODUCTS[0].id, conversions: 1, refunded: 0 }];
    case 'admin_metrics': return { published_products: PRODUCTS.length, registered_affiliates: 3, active_affiliates: 2, total_orders: 4, gross_sales_cents: 19600, refunds_cents: 0, affiliate_sales_cents: 4900, commission_liabilities_cents: 2000, paid_commissions_cents: 1500, commission_last_synced_at: '2026-12-08T00:00:00Z', top_products: [], top_affiliates: [], sales_by_category: [] };
    case 'audit_logs': return [{ id: 'l1', actor_user_id: '22222222-2222-4222-8222-222222222222', action: 'update', resource_type: 'products', resource_id: PRODUCTS[0].id, metadata: {}, created_at: '2026-12-08T00:00:00Z' }];
    default: return [];
  }
}

// ---------------------------------------------------------------- /api imitation
function marketplace(u) {
  const q = (u.searchParams.get('q') ?? '').toLowerCase();
  const category = u.searchParams.get('category');
  const type = u.searchParams.get('commissionType');
  let items = PRODUCTS.filter((p) =>
    (!u.searchParams.get('featured') || p.featured) &&
    (!q || p.name.toLowerCase().includes(q)) &&
    (!category || p.category_id === category) &&
    (!type || p.commission_type === type));
  const sorters = {
    newest: (a, b) => b.published_at.localeCompare(a.published_at),
    price_asc: (a, b) => a.price_cents - b.price_cents,
    price_desc: (a, b) => b.price_cents - a.price_cents,
    commission_desc: (a, b) => b.estimated_commission_cents - a.estimated_commission_cents,
  };
  const sort = sorters[u.searchParams.get('sort')];
  if (sort) items = [...items].sort(sort);
  const pageSize = Number(u.searchParams.get('pageSize') ?? 24);
  const page = Number(u.searchParams.get('page') ?? 1);
  return { items: items.slice((page - 1) * pageSize, page * pageSize), total: items.length, page, pageSize };
}
function api(path, u, method) {
  if (path === '/api/marketplace') return [200, marketplace(u)];
  if (path === '/api/checkout') return [400, { error: 'Demo mode: Stripe is not connected, so checkout is disabled.', code: 'demo_mode' }];
  if (path === '/api/download') return [200, { productName: PRODUCTS[0].name, files: [{ id: 'f1', fileName: 'demo.zip', size: 2048000 }], downloadsUsed: 1, maxDownloads: 5, expiresAt: null }];
  if (path.startsWith('/api/order-status')) return [200, { found: true, paymentStatus: 'paid', fulfillmentStatus: 'fulfilled', productName: PRODUCTS[0].name }];
  if (path === '/api/affiliate/onboard') return [200, { status: 'ready', enrollment: null }];
  if (path === '/api/contact' && method === 'POST') return [200, { ok: true }];
  if (path === '/api/admin/affiliates') return [200, { status: 'active', provisioning: 'ok' }];
  if (path === '/api/admin/health') return [200, { open: ALERTS.filter((a) => a.status === 'open').length, resolved: 0 }];
  if (path === '/api/admin/rewardful/sync') return [200, { commissions: COMMISSIONS.length, payouts: 0 }];
  if (path === '/api/admin/integrations') {
    if (method === 'POST') return [200, { ok: false, detail: 'Demo mode: no real credentials are configured, so nothing was contacted.', warnings: [] }];
    const p = (id, name, missing, steps) => ({ id, name, configuration: 'incomplete', missing, invalid: [], present: [], notes: [], steps, lastCheck: null });
    return [200, {
      providers: [
        p('supabase', 'Supabase', ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY'], ['Create a Supabase project and apply supabase/migrations.']),
        p('stripe', 'Stripe', ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET'], ['Add the webhook endpoint /api/webhooks/stripe.']),
        p('rewardful', 'Rewardful', ['REWARDFUL_API_SECRET', 'REWARDFUL_WEBHOOK_SECRET', 'REWARDFUL_TRACKED_HOSTS', 'VITE_REWARDFUL_API_KEY'], ['Connect Rewardful to the same Stripe account.']),
        p('r2', 'Cloudflare R2', ['R2_ACCOUNT_ID', 'R2_PRIVATE_BUCKET', 'R2_PUBLIC_BUCKET', 'R2_PUBLIC_BASE_URL', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY'], ['Create private and public buckets.']),
        p('resend', 'Resend', ['RESEND_API_KEY', 'EMAIL_FROM', 'SUPPORT_EMAIL'], ['Verify your sending domain.']),
        p('netlify', 'Netlify', ['APP_BASE_URL'], ['Set every variable from .env.example in Netlify.']),
      ],
      jobs: { rewardfulSync: null, healthCheck: null },
    }];
  }
  if (path === '/sitemap.xml') return [200, ''];
  return [200, {}];
}

// ---------------------------------------------------------------- server
const readBody = (req) => new Promise((res) => { let d = ''; req.on('data', (c) => (d += c)); req.on('end', () => { try { res(d ? JSON.parse(d) : {}); } catch { res({}); } }); });

createServer(async (req, res) => {
  const u = new URL(req.url, `http://localhost:${PORT}`);
  const headers = {
    'Access-Control-Allow-Origin': req.headers.origin ?? '*',
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Headers': req.headers['access-control-request-headers'] ?? '*',
    'Access-Control-Allow-Methods': 'GET,POST,PATCH,PUT,DELETE,OPTIONS',
    'Access-Control-Expose-Headers': 'content-range',
    'Content-Type': 'application/json',
  };
  const send = (status, body, extra = {}) => { res.writeHead(status, { ...headers, ...extra }); res.end(body === undefined ? '' : JSON.stringify(body)); };
  if (req.method === 'OPTIONS') return send(204);
  const body = ['POST', 'PATCH', 'PUT'].includes(req.method) ? await readBody(req) : {};
  const who = caller(req);

  // Supabase Auth
  if (u.pathname.startsWith('/auth/v1/')) {
    const ep = u.pathname.slice('/auth/v1/'.length);
    if (ep === 'token') {
      const email = body.email ?? (() => { try { return JSON.parse(Buffer.from(body.refresh_token, 'base64url').toString()).email; } catch { return 'demo@example.test'; } })();
      return send(200, makeSession(email));
    }
    if (ep === 'signup') return send(200, makeSession(body.email ?? 'demo@example.test'));
    if (ep === 'user') return who ? send(200, makeSession(who.email).user) : send(401, { message: 'not signed in' });
    return send(200, {}); // logout, recover, verify…
  }

  // Supabase REST / RPC
  if (u.pathname.startsWith('/rest/v1/')) {
    const table = u.pathname.split('/').pop();
    const isRpc = u.pathname.includes('/rpc/');
    if (isRpc) return send(200, rest(table, u, who));
    const read = req.method === 'GET' || req.method === 'HEAD';
    if (!read) {
      const row = { id: crypto.randomUUID(), ...body };
      const wantsRows = (req.headers.prefer ?? '').includes('return=representation');
      return send(wantsRows ? 201 : 204, wantsRows ? [row] : undefined);
    }
    const data = rest(table, u, who);
    const single = (req.headers.accept ?? '').includes('vnd.pgrst.object');
    const out = single ? (Array.isArray(data) ? data[0] ?? null : data) : Array.isArray(data) ? data : data == null ? [] : [data];
    const n = Array.isArray(data) ? data.length : 1;
    const range = { 'content-range': `0-${Math.max(n - 1, 0)}/${n}` };
    if (req.method === 'HEAD') { res.writeHead(200, { ...headers, ...range }); return res.end(); }
    return send(200, out, range);
  }

  if (u.pathname.startsWith('/api/')) {
    const [status, out] = api(u.pathname, u, req.method);
    return send(status, out);
  }
  send(404, { error: 'not found' });
}).listen(PORT, () => {
  console.log(`Nexus Luma DEMO backend on http://localhost:${PORT} (in-memory demo data; no real services)`);
});
