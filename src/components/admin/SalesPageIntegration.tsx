import { useCallback, useEffect, useState } from 'react';
import { normaliseDomain } from '../../../shared/urls';
import { api } from '../../lib/api';
import { supabase } from '../../lib/supabase';
import { Icon } from '../icons';
import { Alert, Badge, CopyButton } from '../ui';

interface Check { key: string; ok: boolean; message: string }

export const payUrl = (slug: string) => `${window.location.origin}/pay/${slug}`;

/** Compact payment link bar shown at the top of the product editor for every saved product. */
export function PayUrlBar({ slug, published }: { slug: string; published: boolean }) {
  const url = payUrl(slug);
  return (
    <div className="card flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
      <div className="min-w-0 flex-1">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-mist">Payment link — paste into your sales page's Buy Now button</p>
        <p className="mt-1 truncate font-mono text-sm text-sky" title={url}>{url}</p>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {published ? <Badge tone="green">Accepting payments</Badge> : <Badge tone="amber">Active once published</Badge>}
        <CopyButton text={url} label="Copy payment link" copiedLabel="Payment link copied" className="btn-primary btn-sm" toastText="Payment link copied — paste it into your Buy Now button" />
      </div>
    </div>
  );
}

/**
 * Per-product "Sales Page Integration": the payment link, the attribution snippet, the thank-you download box,
 * and live Payment Integration Status from the server's publish checks. No custom code needed.
 */
export function SalesPageIntegration({ productId, slug, salesPageUrl, thankYouUrl, published }: { productId?: string; slug: string; salesPageUrl: string; thankYouUrl: string; published: boolean }) {
  const origin = window.location.origin;
  const [approved, setApproved] = useState<string[] | null>(null);
  const [checks, setChecks] = useState<Check[] | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);

  useEffect(() => {
    supabase.from('approved_domains').select('domain').then(({ data }) => setApproved((data ?? []).map((d) => d.domain as string)));
  }, []);

  const runStatus = useCallback(async () => {
    if (!productId) return;
    setChecking(true);
    setCheckError(null);
    try {
      const r = await api<{ checks: Check[] }>('/api/admin/publish', { body: { productId, dryRun: true } });
      setChecks(r.checks);
    } catch (e) {
      setCheckError((e as Error).message);
    } finally {
      setChecking(false);
    }
  }, [productId]);
  useEffect(() => void runStatus(), [runStatus]);

  const ownHost = window.location.hostname;
  const hostOf = (u: string) => (u ? normaliseDomain(u) : null);
  const domainStatus = (u: string): 'hosted' | 'approved' | 'not_approved' | 'invalid' => {
    if (!u) return 'hosted';
    const h = hostOf(u);
    if (!h || !/^https:\/\//i.test(u)) return 'invalid';
    return h === ownHost || approved?.includes(h) ? 'approved' : 'not_approved';
  };
  const sales = domainStatus(salesPageUrl);
  const thanks = domainStatus(thankYouUrl);
  const s = slug || 'your-product-slug';
  const url = payUrl(s);

  const headSnippet = `<!-- Nexus Luma: add once to every page of your sales site (keeps affiliate credit) -->
<script src="${origin}/embed/nexusluma.js" defer></script>`;
  const buttonSnippet = `<a href="${url}">Buy Now</a>`;
  const thanksSnippet = `<!-- Nexus Luma secure download box — paste on your thank-you page -->
<script src="${origin}/embed/nexusluma.js" defer></script>
<div data-nexusluma-download></div>`;

  const DomainBadge = ({ st }: { st: typeof sales }) => (
    st === 'hosted' ? <Badge tone="sky">Hosted by Nexus Luma</Badge>
      : st === 'approved' ? <Badge tone="green">Approved domain</Badge>
      : st === 'invalid' ? <Badge tone="red">Must be an https:// URL</Badge>
      : <Badge tone="amber">Domain not approved</Badge>
  );
  const LABELS: Record<string, string> = {
    checkout: 'Stripe checkout', deliverables: 'Digital delivery', tracking: 'Sales page & affiliate tracking', thank_you_page: 'Thank-you page',
    required_fields: 'Product information', license: 'Ownership / license', not_sample: 'Real product',
  };
  const allOk = checks?.every((c) => c.ok);

  return (
    <section className="card space-y-5 p-5" aria-labelledby="spi-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="spi-title" className="h2">Sales Page Integration</h3>
        {published ? <Badge tone="green">Checkout live</Badge> : <Badge tone="amber">Publish to accept payments</Badge>}
      </div>

      {/* payment link */}
      <div className="rounded-2xl border border-glow/25 bg-gradient-to-br from-accent/15 via-white/[0.03] to-transparent p-4">
        <p className="label mb-1">Your payment link</p>
        <div className="flex flex-col gap-2 lg:flex-row">
          <input readOnly className="input flex-1 font-mono text-[13px] text-sky" value={url} aria-label="Payment link" onFocus={(e) => e.currentTarget.select()} />
          <CopyButton text={url} label="Copy payment link" copiedLabel="Copied" className="btn-primary" toastText="Payment link copied — paste it into your Buy Now button" />
          {published
            ? <a className="btn-secondary" href={url} target="_blank" rel="noopener noreferrer"><Icon name="cart" className="h-4 w-4" />Test Checkout<span className="sr-only"> (opens Stripe in a new tab)</span></a>
            : <button className="btn-secondary" disabled title="Publish the product first">Test Checkout</button>}
        </div>
        <p className="mt-2 text-xs text-mist">
          Permanent and reusable: every click creates a fresh Stripe Checkout at this product's current price ({published ? 'live now' : 'active once published'}).
          While Stripe is in test mode, pay with card 4242 4242 4242 4242.
        </p>
      </div>

      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        <div><dt className="text-mist">Sales Page URL</dt><dd className="break-all text-white">{salesPageUrl || `${origin}/offer/${s}`} <DomainBadge st={sales} /></dd></div>
        <div><dt className="text-mist">Thank-You Page URL</dt><dd className="break-all text-white">{thankYouUrl || `${origin}/checkout/success`} <DomainBadge st={thanks} /></dd></div>
        <div className="sm:col-span-2"><dt className="text-mist">Affiliate link format</dt><dd className="break-all font-mono text-sky">{origin}/go/{s}?ref=NL-AF-001234</dd></div>
      </dl>
      {(sales === 'not_approved' || thanks === 'not_approved') && (
        <Alert kind="warning">Approve {[sales === 'not_approved' && hostOf(salesPageUrl), thanks === 'not_approved' && hostOf(thankYouUrl)].filter(Boolean).join(' and ')} in <strong>Admin → Settings → Approved domains</strong>. Unapproved pages are never used.</Alert>
      )}

      {/* Payment Integration Status */}
      <div>
        <div className="mb-2 flex items-center justify-between gap-2">
          <p className="label mb-0">Payment Integration Status</p>
          {productId && <button type="button" className="btn-ghost btn-sm" disabled={checking} onClick={() => void runStatus()}><Icon name="refresh" className={`h-4 w-4 ${checking ? 'animate-spin' : ''}`} />{checking ? 'Checking…' : 'Re-check'}</button>}
        </div>
        {!productId ? <p className="text-sm text-mist">Save the product to check its payment integration.</p>
          : checkError ? <Alert kind="error">{checkError}</Alert>
          : !checks ? <p className="text-sm text-mist">Checking…</p>
          : (
            <ul className="space-y-1.5 text-sm" aria-live="polite">
              {checks.map((c) => (
                <li key={c.key} className="flex gap-2">
                  <Icon name={c.ok ? 'check' : 'x'} className={`mt-0.5 h-4 w-4 shrink-0 ${c.ok ? 'text-emerald-300' : 'text-red-300'}`} />
                  <span><strong className="text-white">{LABELS[c.key] ?? c.key}:</strong> <span className="text-mist">{c.message}</span></span>
                </li>
              ))}
              <li className="flex gap-2"><Icon name={published ? 'check' : 'x'} className={`mt-0.5 h-4 w-4 shrink-0 ${published ? 'text-emerald-300' : 'text-amber-300'}`} /><span><strong className="text-white">Published:</strong> <span className="text-mist">{published ? 'Yes — the payment link accepts payments.' : allOk ? 'Ready — publish in step 7 to start accepting payments.' : 'Fix the items above, then publish.'}</span></span></li>
            </ul>
          )}
      </div>

      {/* Snippets */}
      <div className="space-y-2">
        <p className="label mb-0">How to connect your sales page</p>
        <ol className="list-decimal space-y-1 pl-5 text-sm text-mist">
          <li>Paste the <strong className="text-white">Payment link</strong> as the link of your Buy Now button(s).</li>
          <li>Add this script once to your sales site (header or footer). It carries the affiliate's signed click code to the payment link, so affiliates are credited even across domains.</li>
        </ol>
        <div className="flex items-center justify-between gap-2"><span className="text-xs text-mist">Script (once per page)</span><CopyButton text={headSnippet} label="Copy script" /></div>
        <pre className="overflow-x-auto rounded-xl border border-line bg-night/60 p-3 text-xs text-white/85">{headSnippet}</pre>
        <div className="flex items-center justify-between gap-2"><span className="text-xs text-mist">Example button</span><CopyButton text={buttonSnippet} label="Copy button" /></div>
        <pre className="overflow-x-auto rounded-xl border border-line bg-night/60 p-3 text-xs text-white/85">{buttonSnippet}</pre>
        <p className="text-xs text-mist">Without the script, the payment link still works and most browsers still credit the affiliate via a first-party cookie — the script makes attribution reliable on browsers that block it.</p>
      </div>
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2"><span className="label mb-0">Download box (thank-you page)</span><CopyButton text={thanksSnippet} label="Copy code" /></div>
        <pre className="overflow-x-auto rounded-xl border border-line bg-night/60 p-3 text-xs text-white/85">{thanksSnippet}</pre>
      </div>

      <div className="flex flex-wrap gap-2">
        <a className="btn-secondary btn-sm" href={salesPageUrl || `${origin}/offer/${s}`} target="_blank" rel="noopener noreferrer">Preview sales page <Icon name="external" className="h-4 w-4" /></a>
        <a className="btn-secondary btn-sm" href={`${origin}/marketplace/${s}`} target="_blank" rel="noopener noreferrer">Preview listing <Icon name="external" className="h-4 w-4" /></a>
      </div>
    </section>
  );
}
