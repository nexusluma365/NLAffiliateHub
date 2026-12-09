// Local DEMO backend — for running the full UI on a laptop without Supabase/Stripe/R2/Resend.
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
  cat('10000000-0000-4000-8000-000000000001', 'Rent Ready'),
  cat('10000000-0000-4000-8000-000000000002', 'Credit'),
];
const NAMES = [
  'RentReady',
  'Credit Offer',
];
const product = (i) => {
  const price = 2900 + i * 1000;
  const pct = i % 3 !== 0;
  return {
    id: `00000000-0000-4000-8000-0000000000${String(i).padStart(2, '0')}`,
    slug: NAMES[i - 1].toLowerCase().replace(/\W+/g, '-'),
    name: NAMES[i - 1],
    category_id: CATS[i - 1].id,
    image_url: null,
    transformation_description: 'Demo listing for local marketplace testing.',
    short_description: 'Demo offer for local preview and testing.',
    price_cents: price,
    currency: 'usd',
    commission_type: pct ? 'percentage' : 'fixed',
    commission_value: pct ? 4000 : 1500,
    commission_display: '',
    estimated_commission_cents: pct ? Math.floor(price * 0.4) : 1500,
    featured: i <= 6,
    is_sample: false,
    published_at: new Date(Date.UTC(2026, 11, i)).toISOString(),
    sales_page_url: `${APP}/offer/${NAMES[i - 1].toLowerCase().replace(/\W+/g, '-')}`,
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
  id: 'aaaaaaaa-0000-4000-8000-000000000001', user_id: 'p-affiliate', public_id: 'NL-AF-001001', status: 'active', status_reason: null,
  website_url: null, promo_channel: 'youtube', payout_method: 'none', payout_email: null, stripe_connect_account_id: null, stripe_payouts_enabled: false,
  application_date: '2026-12-01T00:00:00Z', approved_at: '2026-12-01T00:00:00Z',
};
const enroll = (p, i, status = 'active') => ({
  id: `e${i}`, affiliate_id: AFF.id, product_id: p.id, enrollment_status: status,
  referral_url: `${APP}/go/${p.slug}?ref=${AFF.public_id}`, selected_at: '2026-12-02T00:00:00Z', removed_at: status === 'removed' ? '2026-12-05T00:00:00Z' : null,
  created_at: '2026-12-02T00:00:00Z', products: fullProduct(p),
});
let ENROLL = PRODUCTS.slice(0, 1).map((p, i) => enroll(p, i));
const day = (n) => new Date(Date.now() - n * 86400000).toISOString();
const COMMISSIONS = ['pending', 'approved', 'scheduled', 'paid', 'reversed'].map((s, i) => {
  const p = PRODUCTS[i % PRODUCTS.length];
  const amount = Math.floor(p.price_cents * 0.4);
  return {
    id: `cm${i}`, order_id: `order-${i}`, affiliate_id: AFF.id, product_id: p.id, basis_cents: p.price_cents, commission_type: 'percentage', commission_value: 4000,
    original_amount_cents: amount, amount_cents: s === 'reversed' ? 0 : amount, currency: 'usd', status: s,
    hold_until: s === 'pending' ? day(-20) : day(10), hold_reason: null, approved_at: s === 'pending' ? null : day(i), paid_at: s === 'paid' ? day(1) : null,
    reversed_at: s === 'reversed' ? day(2) : null, reversal_reason: s === 'reversed' ? 'Order refunded' : null, payout_id: s === 'paid' ? 'po1' : s === 'scheduled' ? 'po2' : null,
    created_at: day(i * 9 + 2), products: { name: p.name },
  };
});
const PAYOUTS = [
  { id: 'po1', affiliate_id: AFF.id, amount_cents: COMMISSIONS[3].amount_cents, currency: 'usd', method: 'manual', status: 'paid', stripe_transfer_id: null, external_reference: 'DEMO-PAYPAL-1', failure_reason: null, created_at: day(3), paid_at: day(1), affiliates: { public_id: AFF.public_id } },
  { id: 'po2', affiliate_id: AFF.id, amount_cents: COMMISSIONS[2].amount_cents, currency: 'usd', method: 'manual', status: 'processing', stripe_transfer_id: null, external_reference: null, failure_reason: null, created_at: day(0), paid_at: null, affiliates: { public_id: AFF.public_id } },
];
const SETTINGS = { id: true, attribution_window_days: 30, commission_hold_days: 30, max_products_per_affiliate: 2, payout_minimum_cents: 2500, require_commission_review: false };
function stats(days = 90) {
  const daily = Array.from({ length: Math.min(days, 365) }, (_, i) => {
    const d = new Date(Date.now() - (Math.min(days, 365) - 1 - i) * 86400000).toISOString().slice(0, 10);
    const clicks = (i * 7) % 11;
    return { day: d, clicks, unique_clicks: Math.ceil(clicks * 0.7), orders: i % 13 === 0 ? 1 : 0, commission_cents: i % 13 === 0 ? 1160 : 0 };
  });
  const sum = (k) => daily.reduce((a, d) => a + d[k], 0);
  const by = (st) => COMMISSIONS.filter((c) => c.status === st).reduce((a, c) => a + c.amount_cents, 0);
  return {
    totals: { clicks: sum('clicks'), unique_clicks: sum('unique_clicks'), orders: COMMISSIONS.length, refunded_orders: 1, gross_sales_cents: COMMISSIONS.filter((c) => c.status !== 'reversed').reduce((a, c) => a + c.basis_cents, 0),
      pending_cents: by('pending'), approved_cents: by('approved'), scheduled_cents: by('scheduled'), paid_cents: by('paid'), reversed_cents: COMMISSIONS[4].original_amount_cents,
      available_cents: by('approved'), lifetime_cents: COMMISSIONS.reduce((a, c) => a + c.amount_cents, 0) },
    products: PRODUCTS.map((p, i) => ({ product_id: p.id, name: p.name, slug: p.slug, selected: ENROLL.some((e) => e.product_id === p.id && e.enrollment_status === 'active'), clicks: 40 - i * 15, unique_clicks: 30 - i * 12, orders: 3 - i, sales_cents: p.price_cents * (3 - i), commission_cents: Math.floor(p.price_cents * 0.4) * (3 - i) })),
    daily,
    recent_clicks: Array.from({ length: 6 }, (_, i) => ({ id: `k${i}`, product_name: PRODUCTS[i % PRODUCTS.length].name, product_id: PRODUCTS[i % PRODUCTS.length].id, created_at: new Date(Date.now() - i * 1800000).toISOString(), device: i % 2 ? 'desktop' : 'mobile', is_unique: i % 3 !== 0, eligible: true, referrer_host: i % 2 ? 'youtube.com' : null })),
  };
}
const NOTIFICATIONS = [
  { id: 'n1', kind: 'commission_earned', title: 'New sale — commission pending', body: `A customer bought ${PRODUCTS[0].name} through your link. You earned $11.60, payable after the 30-day holding period.`, product_id: PRODUCTS[0].id, created_at: new Date(Date.now() - 3600000).toISOString(), read_at: null },
  { id: 'n2', kind: 'payout_sent', title: 'Payout sent: $15.60', body: 'Paid to your payout account. Reference: DEMO-PAYPAL-1.', product_id: null, created_at: day(1), read_at: day(1) },
];
const ALERTS = [
  { id: 'al1', dedupe_key: 'jobs:stale', severity: 'critical', category: 'scheduler', title: 'Commission approval job is not running (demo)', message: 'The hourly commission job has not run successfully yet.', recommended_action: 'Check that scheduled functions are enabled in Netlify (Functions → ledger-scheduled).', product_id: null, order_id: null, status: 'open', occurrences: 3, first_seen_at: '2026-12-08T08:00:00Z', last_seen_at: new Date().toISOString(), resolved_at: null, products: null },
  { id: 'al2', dedupe_key: `product:${PRODUCTS[0].id}:license`, severity: 'warning', category: 'licensing', title: 'License documentation missing or unverified (demo)', message: `"${PRODUCTS[0].name}" is published but its license is unverified.`, recommended_action: 'Mark it as owned by Nexus Luma in the Licensing step.', product_id: PRODUCTS[0].id, order_id: null, status: 'open', occurrences: 1, first_seen_at: '2026-12-08T08:00:00Z', last_seen_at: '2026-12-08T09:00:00Z', resolved_at: null, products: { name: PRODUCTS[0].name } },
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
      return pid ? ENROLL.find((e) => e.product_id === pid) ?? null : ENROLL;
    }
    case 'commissions': {
      const pid = eq(u, 'product_id');
      return pid ? COMMISSIONS.filter((c) => c.product_id === pid) : COMMISSIONS.map((c) => ({ ...c, affiliates: { public_id: AFF.public_id, profiles: { email: 'affiliate@example.test' } } }));
    }
    case 'payouts': return PAYOUTS;
    case 'program_settings': return SETTINGS;
    case 'affiliate_notifications': return NOTIFICATIONS;
    case 'system_alerts': return ALERTS.filter((a) => a.status === (eq(u, 'status') || 'open'));
    case 'mark_notifications_read': NOTIFICATIONS.forEach((n) => (n.read_at ??= new Date().toISOString())); return null;
    case 'sync_state': return { last_synced_at: '2026-12-08T00:00:00Z', last_status: 'ok', last_error: null };
    case 'affiliate_dashboard_stats': return stats(Number(u.searchParams.get('p_days') ?? 90));
    case 'admin_affiliate_summary': return [{ affiliate_id: AFF.id, clicks: 120, orders: 5, sales_cents: 19600, commission_cents: 7840, available_cents: COMMISSIONS[1].amount_cents, paid_cents: PAYOUTS[0].amount_cents, selected_products: ENROLL.filter((e) => e.enrollment_status === 'active').map((e) => e.products.name) }];
    case 'admin_payout_balances': return [{ affiliate_id: AFF.id, currency: 'usd', available_cents: COMMISSIONS[1].amount_cents, pending_cents: COMMISSIONS[0].amount_cents, in_flight: true }];
    case 'admin_metrics': return {
      published_products: PRODUCTS.length, registered_affiliates: 3, active_affiliates: 2, total_orders: 5, affiliate_orders: 5, affiliate_sales_cents: 19600,
      gross_sales_cents: 19600, discounts_cents: 0, taxes_cents: 0, stripe_fees_cents: 899, orders_missing_fee_data: 0, refunds_cents: 3900, chargebacks_cents: 0, dispute_fees_cents: 0,
      commissions_earned_cents: 6280, commissions_reversed_cents: 1560, commission_pending_cents: COMMISSIONS[0].amount_cents, commission_approved_cents: COMMISSIONS[1].amount_cents,
      commission_scheduled_cents: PAYOUTS[1].amount_cents, payouts_completed_cents: PAYOUTS[0].amount_cents, commission_liabilities_cents: 3400, net_revenue_cents: 19600 - 899 - 3900 - 6280,
      top_products: PRODUCTS.map((p) => ({ id: p.id, name: p.name, orders: 2, sales_cents: p.price_cents * 2 })),
      top_affiliates: [{ id: AFF.id, public_id: AFF.public_id, full_name: 'Demo Affiliate', conversions: 5, sales_cents: 19600, commission_cents: 6280 }], sales_by_category: [],
    };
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
  if (path.startsWith('/api/order-status')) return [200, { found: true, paymentStatus: 'paid', fulfillmentStatus: 'fulfilled', productName: PRODUCTS[0].name, orderId: 'cccccccc-0000-4000-8000-000000000001' }];
  if (path === '/api/order/recover' || path === '/api/order/resend') return [200, { ok: true }];
  if (path === '/api/affiliate/onboard') return [200, { status: 'ready', affiliateId: AFF.id, publicId: AFF.public_id, enrollment: null }];
  if (path === '/api/affiliate/products/select') {
    const { productId, replaceProductId } = u.__body ?? {};
    const active = ENROLL.filter((e) => e.enrollment_status === 'active' && e.product_id !== productId && e.product_id !== replaceProductId);
    if (active.length >= SETTINGS.max_products_per_affiliate) return [409, { error: 'You can promote up to 2 products at a time. Remove or replace one of your current products first.', code: 'selection_limit' }];
    if (replaceProductId) ENROLL = ENROLL.map((e) => (e.product_id === replaceProductId ? { ...e, enrollment_status: 'removed', removed_at: new Date().toISOString() } : e));
    const p = PRODUCTS.find((x) => x.id === productId);
    if (!p) return [404, { error: 'Product not found.' }];
    ENROLL = [...ENROLL.filter((e) => e.product_id !== productId), enroll(p, ENROLL.length + 1)];
    return [200, { enrollment: ENROLL.at(-1) }];
  }
  if (path === '/api/affiliate/products/remove') {
    const { productId } = u.__body ?? {};
    ENROLL = ENROLL.map((e) => (e.product_id === productId && e.enrollment_status === 'active' ? { ...e, enrollment_status: 'removed', removed_at: new Date().toISOString() } : e));
    return [200, { removed: true }];
  }
  if (path.startsWith('/api/affiliate/payouts/')) return [409, { error: 'Demo mode: payouts are not connected.', code: 'demo_mode' }];
  if (path === '/api/admin/finance') return [200, { stripe: { available: [{ amount: 12000, currency: 'usd' }], pending: [{ amount: 3400, currency: 'usd' }], mode: 'test' } }];
  if (path === '/api/admin/payouts' || path === '/api/admin/commissions') return [200, { results: [], ok: true }];
  if (path === '/api/contact' && method === 'POST') return [200, { ok: true }];
  if (path === '/api/admin/affiliates') return [200, { status: 'active' }];
  if (path === '/api/admin/health') return [200, { open: ALERTS.filter((a) => a.status === 'open').length, resolved: 0 }];
  if (path === '/api/admin/integrations') {
    if (method === 'POST') return [200, { ok: false, detail: 'Demo mode: no real credentials are configured, so nothing was contacted.', warnings: [] }];
    const p = (id, name, missing, steps) => ({ id, name, configuration: 'incomplete', missing, invalid: [], present: [], notes: [], steps, lastCheck: null });
    return [200, {
      providers: [
        p('supabase', 'Supabase', ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY'], ['Create a Supabase project and apply supabase/migrations.']),
        p('stripe', 'Stripe', ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET'], ['Add the webhook endpoint /api/webhooks/stripe.']),
        p('r2', 'Cloudflare R2', ['R2_ACCOUNT_ID', 'R2_PRIVATE_BUCKET', 'R2_PUBLIC_BUCKET', 'R2_PUBLIC_BASE_URL', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY'], ['Create private and public buckets.']),
        p('resend', 'Resend', ['RESEND_API_KEY', 'EMAIL_FROM', 'SUPPORT_EMAIL'], ['Verify your sending domain.']),
        p('netlify', 'Netlify', ['APP_BASE_URL'], ['Set every variable from .env.example in Netlify.']),
      ],
      jobs: { ledgerJobs: null, healthCheck: null },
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
    u.__body = body;
    const [status, out] = api(u.pathname, u, req.method);
    return send(status, out);
  }
  send(404, { error: 'not found' });
}).listen(PORT, () => {
  console.log(`Nexus Luma DEMO backend on http://localhost:${PORT} (in-memory demo data; no real services)`);
});
