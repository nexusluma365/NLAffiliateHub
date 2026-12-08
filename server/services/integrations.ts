// Integration Setup Center: which provider settings are present and valid, plus safe, read-only
// "Test connection" calls. Works when configuration is incomplete (that is when it is needed),
// so it reads the environment directly instead of the strict runtime() config.
// Never returns secret values: only variable NAMES and non-secret facts (e.g. Stripe test/live mode).
import { createServiceClient } from '../repo/supabase';
import { createStripeGateway } from '../clients/stripe';
import { RewardfulClient } from '../clients/rewardful';
import { R2Storage } from '../clients/r2';
import { silentLogger } from '../logger';

export type ProviderId = 'supabase' | 'stripe' | 'rewardful' | 'r2' | 'resend' | 'netlify';
type EnvSource = Record<string, string | undefined>;

interface VarSpec { name: string; secret: boolean; required: boolean; buildTime?: boolean; check?: (v: string) => string | null }

const url = (v: string) => { try { new URL(v); return null; } catch { return 'must be a full URL'; } };
const prefix = (...p: string[]) => (v: string) => (p.some((x) => v.startsWith(x)) ? null : `must start with ${p.join(' or ')}`);
const min = (n: number) => (v: string) => (v.length >= n ? null : 'looks too short');
const email = (v: string) => (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v) || /<[^@\s]+@[^@\s]+>/.test(v) ? null : 'must be an email address');

export const PROVIDERS: Record<ProviderId, { name: string; vars: VarSpec[]; steps: string[] }> = {
  supabase: {
    name: 'Supabase',
    vars: [
      { name: 'SUPABASE_URL', secret: false, required: true, check: url },
      { name: 'SUPABASE_ANON_KEY', secret: false, required: true, check: min(20) },
      { name: 'SUPABASE_SERVICE_ROLE_KEY', secret: true, required: true, check: min(20) },
      { name: 'VITE_SUPABASE_URL', secret: false, required: true, buildTime: true, check: url },
      { name: 'VITE_SUPABASE_ANON_KEY', secret: false, required: true, buildTime: true, check: min(20) },
    ],
    steps: [
      'Create a Supabase project and copy URL, anon key and service-role key from Project Settings → API.',
      'Apply every file in supabase/migrations (supabase db push, or paste them into the SQL editor in order).',
      'Auth → Providers → Email: enable "Confirm email". Auth → URL configuration: add https://<site>/affiliate/login and https://<site>/affiliate/reset-password.',
      'Database → Replication: confirm the supabase_realtime publication includes referral_attributions, commission_snapshots, affiliate_notifications and system_alerts (the phase 3 migration adds them).',
    ],
  },
  stripe: {
    name: 'Stripe',
    vars: [
      { name: 'STRIPE_SECRET_KEY', secret: true, required: true, check: prefix('sk_', 'rk_') },
      { name: 'STRIPE_WEBHOOK_SECRET', secret: true, required: true, check: prefix('whsec_') },
      { name: 'VITE_STRIPE_PUBLISHABLE_KEY', secret: false, required: false, buildTime: true, check: prefix('pk_') },
    ],
    steps: [
      'Developers → API keys: copy the secret key (use a test key until launch).',
      'Developers → Webhooks → Add endpoint https://<site>/api/webhooks/stripe with events: checkout.session.completed, checkout.session.async_payment_succeeded, checkout.session.async_payment_failed, checkout.session.expired, charge.refunded, charge.dispute.created, charge.dispute.closed. Copy its signing secret.',
      'Connect the SAME Stripe account to Rewardful (Rewardful → Settings → Stripe) so Rewardful sees the sales.',
    ],
  },
  rewardful: {
    name: 'Rewardful',
    vars: [
      { name: 'REWARDFUL_API_SECRET', secret: true, required: true, check: min(8) },
      { name: 'REWARDFUL_WEBHOOK_SECRET', secret: true, required: true, check: min(8) },
      { name: 'REWARDFUL_TRACKED_HOSTS', secret: false, required: true },
      { name: 'REWARDFUL_DEFAULT_CAMPAIGN_ID', secret: false, required: false },
      { name: 'VITE_REWARDFUL_API_KEY', secret: false, required: true, buildTime: true, check: min(4) },
    ],
    steps: [
      'Company settings: copy the public API Key (for rw.js) and the API Secret.',
      'Settings → Stripe: connect the same Stripe account used for checkout.',
      'Campaigns: create the campaign(s) whose commission matches your listings; copy the default campaign id.',
      'Webhooks: add https://<site>/api/webhooks/rewardful with referral.converted, commission.created/updated/paid/voided, payout.updated/due/paid, affiliate.updated; copy the signing secret.',
      'Set REWARDFUL_TRACKED_HOSTS to the hostname(s) of your sales pages (they must load rw.js).',
    ],
  },
  r2: {
    name: 'Cloudflare R2',
    vars: [
      { name: 'R2_ACCOUNT_ID', secret: false, required: true, check: min(4) },
      { name: 'R2_ENDPOINT', secret: false, required: false, check: url },
      { name: 'R2_PRIVATE_BUCKET', secret: false, required: true, check: min(3) },
      { name: 'R2_PUBLIC_BUCKET', secret: false, required: true, check: min(3) },
      { name: 'R2_PUBLIC_BASE_URL', secret: false, required: true, check: url },
      { name: 'R2_ACCESS_KEY_ID', secret: true, required: true, check: min(8) },
      { name: 'R2_SECRET_ACCESS_KEY', secret: true, required: true, check: min(8) },
      { name: 'VITE_R2_PUBLIC_BASE_URL', secret: false, required: false, buildTime: true, check: url },
    ],
    steps: [
      'Create a PRIVATE bucket for paid files and license documents, and a PUBLIC bucket for images and promo resources.',
      'Give the public bucket a custom domain or r2.dev URL (R2_PUBLIC_BASE_URL).',
      'R2 → Manage API tokens: create an Object Read & Write token scoped to both buckets.',
      'Add the CORS rule from docs/INTEGRATIONS.md to both buckets so admin uploads work from the browser.',
      'Paid files already in a public bucket: follow docs/R2_MIGRATION.md.',
    ],
  },
  resend: {
    name: 'Resend',
    vars: [
      { name: 'RESEND_API_KEY', secret: true, required: true, check: prefix('re_') },
      { name: 'EMAIL_FROM', secret: false, required: true, check: email },
      { name: 'SUPPORT_EMAIL', secret: false, required: true, check: email },
      { name: 'ADMIN_ALERT_EMAILS', secret: false, required: false },
    ],
    steps: [
      'Domains → Add domain, add the DNS records Resend shows (SPF/DKIM), and wait for "Verified".',
      'API Keys → create a key (a full-access key also lets this page confirm the domain is verified).',
      'Set EMAIL_FROM to an address on the verified domain, e.g. "Nexus Luma <orders@mail.yourdomain.com>".',
    ],
  },
  netlify: {
    name: 'Netlify',
    vars: [
      { name: 'APP_BASE_URL', secret: false, required: true, check: url },
      { name: 'AFFILIATE_AUTO_APPROVE', secret: false, required: false },
    ],
    steps: [
      'Site configuration → Environment variables: add every variable from .env.example (scope: all; VITE_* must exist at build time).',
      'Redeploy after changing any VITE_* variable — they are baked into the browser bundle at build time.',
      'Functions: confirm rewardful-sync-scheduled and health-check-scheduled appear as scheduled functions.',
      'Domain management: point your domain at the site and set APP_BASE_URL to that exact https origin.',
    ],
  },
};

export interface ProviderStatus {
  id: ProviderId;
  name: string;
  configuration: 'complete' | 'incomplete';
  missing: string[];
  invalid: { name: string; reason: string }[];
  present: string[];
  notes: string[];
  steps: string[];
}

export function configurationStatus(env: EnvSource): ProviderStatus[] {
  return (Object.keys(PROVIDERS) as ProviderId[]).map((id) => {
    const p = PROVIDERS[id];
    const missing: string[] = [];
    const invalid: { name: string; reason: string }[] = [];
    const present: string[] = [];
    for (const v of p.vars) {
      const value = env[v.name]?.trim();
      if (!value) {
        if (v.required) missing.push(v.name);
        continue;
      }
      present.push(v.name);
      const problem = v.check?.(value);
      if (problem) invalid.push({ name: v.name, reason: problem });
    }
    const notes: string[] = [];
    if (id === 'stripe' && env.STRIPE_SECRET_KEY) notes.push(env.STRIPE_SECRET_KEY.includes('_live_') ? 'Stripe LIVE mode key' : 'Stripe TEST mode key');
    if (id === 'supabase' && env.SUPABASE_URL && env.VITE_SUPABASE_URL && env.SUPABASE_URL !== env.VITE_SUPABASE_URL) {
      invalid.push({ name: 'VITE_SUPABASE_URL', reason: 'differs from SUPABASE_URL' });
    }
    if (id === 'rewardful' && env.REWARDFUL_TRACKED_HOSTS && env.APP_BASE_URL) {
      try {
        const host = new URL(env.APP_BASE_URL).hostname.toLowerCase();
        const hosts = env.REWARDFUL_TRACKED_HOSTS.split(',').map((h) => h.trim().toLowerCase());
        if (!hosts.includes(host)) notes.push(`APP_BASE_URL host ${host} is not in REWARDFUL_TRACKED_HOSTS, so hosted /offer pages cannot be promoted.`);
      } catch { /* reported as invalid above */ }
    }
    if (p.vars.some((v) => v.buildTime)) notes.push('VITE_* variables are read when the site is built; redeploy after changing them.');
    return { id, name: p.name, configuration: missing.length || invalid.length ? 'incomplete' : 'complete', missing, invalid, present, notes, steps: p.steps };
  });
}

export interface TestResult { ok: boolean; detail: string; warnings: string[] }

/** Read-only connectivity checks. Errors are summarised without echoing credentials. */
export async function testIntegration(id: ProviderId, env: EnvSource, fetchImpl: typeof fetch = fetch): Promise<TestResult> {
  const status = configurationStatus(env).find((s) => s.id === id)!;
  if (status.missing.length) return { ok: false, detail: `Missing: ${status.missing.join(', ')}`, warnings: [] };
  const warnings = [...status.invalid.map((i) => `${i.name} ${i.reason}`)];
  try {
    switch (id) {
      case 'supabase': {
        const db = createServiceClient(env.SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!);
        const products = await db.from('products').select('id', { count: 'exact', head: true });
        if (products.error) return { ok: false, detail: `Database query failed: ${products.error.message}`, warnings };
        const phase3 = await db.from('system_alerts').select('id', { head: true, count: 'exact' });
        if (phase3.error) warnings.push('Phase 3 migration (20261209000000) does not appear to be applied.');
        return { ok: true, detail: `Connected. ${products.count ?? 0} product(s) in the catalog.`, warnings };
      }
      case 'stripe': {
        await createStripeGateway(env.STRIPE_SECRET_KEY!, env.STRIPE_WEBHOOK_SECRET!).ping();
        return { ok: true, detail: `API key accepted (${env.STRIPE_SECRET_KEY!.includes('_live_') ? 'live' : 'test'} mode). The webhook secret is verified on the first delivered event.`, warnings };
      }
      case 'rewardful': {
        const client = new RewardfulClient({ apiSecret: env.REWARDFUL_API_SECRET!, logger: silentLogger, fetchImpl, maxRetries: 0 });
        const campaigns = await client.listCampaigns();
        const def = env.REWARDFUL_DEFAULT_CAMPAIGN_ID?.trim();
        if (def && !campaigns.some((c) => c.id === def)) warnings.push('REWARDFUL_DEFAULT_CAMPAIGN_ID does not match any campaign.');
        if (!campaigns.length) warnings.push('No campaigns exist yet; create one before publishing products.');
        return { ok: true, detail: `API secret accepted. ${campaigns.length} campaign(s) found.`, warnings };
      }
      case 'r2': {
        const storage = new R2Storage({
          accountId: env.R2_ACCOUNT_ID!, endpoint: env.R2_ENDPOINT || undefined, accessKeyId: env.R2_ACCESS_KEY_ID!,
          secretAccessKey: env.R2_SECRET_ACCESS_KEY!, privateBucket: env.R2_PRIVATE_BUCKET!, publicBucket: env.R2_PUBLIC_BUCKET!, publicBaseUrl: env.R2_PUBLIC_BASE_URL!,
        });
        // HEAD of a key that does not exist: 404 proves the credentials can reach each bucket.
        await storage.head('private', '__nexus_luma_healthcheck__');
        await storage.head('public', '__nexus_luma_healthcheck__');
        return { ok: true, detail: 'Both buckets are reachable with the configured token.', warnings };
      }
      case 'resend': {
        const res = await fetchImpl('https://api.resend.com/domains', { headers: { Authorization: `Bearer ${env.RESEND_API_KEY}` } });
        if (res.status === 401 || res.status === 403) {
          const body = (await res.json().catch(() => ({}))) as { name?: string };
          if (body.name === 'restricted_api_key') {
            return { ok: true, detail: 'Sending-only API key accepted. Domain verification cannot be read with this key — confirm it in the Resend dashboard.', warnings };
          }
          return { ok: false, detail: 'Resend rejected the API key.', warnings };
        }
        if (!res.ok) return { ok: false, detail: `Resend returned HTTP ${res.status}.`, warnings };
        const { data } = (await res.json()) as { data?: { name: string; status: string }[] };
        const fromDomain = (env.EMAIL_FROM!.match(/@([^>\s]+)/)?.[1] ?? '').toLowerCase();
        const domain = data?.find((d) => d.name.toLowerCase() === fromDomain);
        if (!domain) return { ok: false, detail: `The EMAIL_FROM domain "${fromDomain}" is not added in Resend.`, warnings };
        if (domain.status !== 'verified') return { ok: false, detail: `Domain ${fromDomain} is "${domain.status}" in Resend — finish DNS verification.`, warnings };
        return { ok: true, detail: `API key accepted and ${fromDomain} is verified.`, warnings };
      }
      case 'netlify': {
        const onNetlify = env.NETLIFY === 'true';
        if (!onNetlify) warnings.push('Not running on Netlify (local development).');
        if (env.CONTEXT && env.CONTEXT !== 'production') warnings.push(`Deploy context is "${env.CONTEXT}".`);
        if (env.URL && env.APP_BASE_URL && new URL(env.URL).origin !== new URL(env.APP_BASE_URL).origin) {
          warnings.push(`APP_BASE_URL (${new URL(env.APP_BASE_URL).origin}) differs from the site's primary URL (${new URL(env.URL).origin}); make sure it is your custom domain.`);
        }
        return { ok: true, detail: onNetlify ? `Running on Netlify (${env.CONTEXT ?? 'unknown'} context).` : 'Configuration present.', warnings };
      }
    }
  } catch (err) {
    return { ok: false, detail: safeError(err, env), warnings };
  }
}

/** Provider error text with any configured secret value redacted. */
function safeError(err: unknown, env: EnvSource): string {
  let msg = (err as Error)?.message ?? 'Unknown error';
  for (const p of Object.values(PROVIDERS)) for (const v of p.vars) {
    const val = env[v.name];
    if (v.secret && val && val.length >= 6) msg = msg.split(val).join('[redacted]');
  }
  return msg.slice(0, 300);
}
