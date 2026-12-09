import { useEffect, useState } from 'react';
import { normaliseDomain } from '../../../shared/urls';
import { supabase } from '../../lib/supabase';
import { Icon } from '../icons';
import { Alert, Badge, CopyButton } from '../ui';

/**
 * Per-product "Sales Page Integration": everything needed to sell this product from ANY approved website
 * through Nexus Luma's Stripe checkout, with affiliate attribution and secure delivery. No custom code.
 */
export function SalesPageIntegration({ slug, salesPageUrl, thankYouUrl, published }: { slug: string; salesPageUrl: string; thankYouUrl: string; published: boolean }) {
  const origin = window.location.origin;
  const [approved, setApproved] = useState<string[] | null>(null);
  useEffect(() => {
    supabase.from('approved_domains').select('domain').then(({ data }) => setApproved((data ?? []).map((d) => d.domain as string)));
  }, []);
  const ownHost = window.location.hostname;
  const hostOf = (u: string) => (u ? normaliseDomain(u) : null);
  const status = (u: string): 'hosted' | 'approved' | 'not_approved' | 'invalid' => {
    if (!u) return 'hosted';
    const h = hostOf(u);
    if (!h || !/^https:\/\//i.test(u)) return 'invalid';
    return h === ownHost || approved?.includes(h) ? 'approved' : 'not_approved';
  };
  const sales = status(salesPageUrl);
  const thanks = status(thankYouUrl);
  const external = Boolean(salesPageUrl) && hostOf(salesPageUrl) !== ownHost;
  const s = slug || 'your-product-slug';

  const buySnippet = `<!-- Nexus Luma Buy Now: ${s} — paste on your sales page -->
<script src="${origin}/embed/nexusluma.js" defer></script>
<a href="${origin}/buy/${s}" data-nexusluma-buy="${s}">Buy Now</a>`;
  const thanksSnippet = `<!-- Nexus Luma secure download box — paste on your thank-you page -->
<script src="${origin}/embed/nexusluma.js" defer></script>
<div data-nexusluma-download></div>`;

  const Badge2 = ({ st }: { st: typeof sales }) => (
    st === 'hosted' ? <Badge tone="sky">Hosted by Nexus Luma</Badge>
      : st === 'approved' ? <Badge tone="green">Approved domain</Badge>
      : st === 'invalid' ? <Badge tone="red">Must be an https:// URL</Badge>
      : <Badge tone="amber">Domain not approved</Badge>
  );

  return (
    <section className="card space-y-4 p-5" aria-labelledby="spi-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="spi-title" className="h2">Sales Page Integration</h3>
        {published ? <Badge tone="green">Checkout live</Badge> : <Badge tone="amber">Publish to enable checkout</Badge>}
      </div>
      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        <div><dt className="text-mist">Product slug</dt><dd className="font-mono text-white">{s}</dd></div>
        <div><dt className="text-mist">Affiliate link example</dt><dd className="break-all font-mono text-sky">{origin}/go/{s}?ref=NL-AF-001234</dd></div>
        <div><dt className="text-mist">Sales page</dt><dd className="break-all text-white">{salesPageUrl || `${origin}/offer/${s}`} <Badge2 st={sales} /></dd></div>
        <div><dt className="text-mist">Thank-you page</dt><dd className="break-all text-white">{thankYouUrl || `${origin}/checkout/success`} <Badge2 st={thanks} /></dd></div>
      </dl>
      {(sales === 'not_approved' || thanks === 'not_approved') && (
        <Alert kind="warning">Add {[sales === 'not_approved' && hostOf(salesPageUrl), thanks === 'not_approved' && hostOf(thankYouUrl)].filter(Boolean).join(' and ')} under <strong>Admin → Settings → Approved domains</strong>. Unapproved pages are never used for redirects.</Alert>
      )}
      <ol className="list-decimal space-y-1 pl-5 text-sm text-mist">
        <li>Affiliates share <span className="font-mono">/go/{s}?ref=…</span>. Visitors land on the sales page with a signed <span className="font-mono">nlc</span> code that credits the affiliate.</li>
        <li>{external ? 'On your external sales page, paste the Buy Now snippet. Every button with data-nexusluma-buy goes to Nexus Luma checkout at this product’s price.' : 'The hosted sales page already has a working Buy button.'}</li>
        <li>After Stripe confirms payment, the buyer is sent to the thank-you page with a secure download link (valid 24 hours; also emailed).</li>
      </ol>
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2"><span className="label mb-0">Buy Now snippet (sales page)</span><CopyButton text={buySnippet} label="Copy code" /></div>
        <pre className="overflow-x-auto rounded-xl border border-line bg-night/60 p-3 text-xs text-white/85">{buySnippet}</pre>
        <p className="text-xs text-mist">Already have a styled button? Add <span className="font-mono">data-nexusluma-buy="{s}"</span> to it and load the script once. Without JavaScript the plain link still works (without affiliate credit).</p>
      </div>
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2"><span className="label mb-0">Download box (thank-you page)</span><CopyButton text={thanksSnippet} label="Copy code" /></div>
        <pre className="overflow-x-auto rounded-xl border border-line bg-night/60 p-3 text-xs text-white/85">{thanksSnippet}</pre>
      </div>
      <div className="flex flex-wrap gap-2">
        {published
          ? <a className="btn-primary btn-sm" href={`${origin}/buy/${s}`} target="_blank" rel="noopener noreferrer"><Icon name="cart" className="h-4 w-4" />Test checkout<span className="sr-only"> (opens Stripe in a new tab)</span></a>
          : <button className="btn-primary btn-sm" disabled title="Publish the product first">Test checkout</button>}
        <a className="btn-secondary btn-sm" href={salesPageUrl || `${origin}/offer/${s}`} target="_blank" rel="noopener noreferrer">Preview sales page <Icon name="external" className="h-4 w-4" /></a>
        <a className="btn-secondary btn-sm" href={`${origin}/marketplace/${s}`} target="_blank" rel="noopener noreferrer">Preview listing <Icon name="external" className="h-4 w-4" /></a>
      </div>
      <p className="text-xs text-mist">Test checkout uses your configured Stripe keys — while Stripe is in test mode, pay with card 4242 4242 4242 4242; nothing is charged.</p>
    </section>
  );
}
