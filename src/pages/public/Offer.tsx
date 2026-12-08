// Hosted sales page (customer-facing). rw.js (index.html) records ?via= visits; the Buy button
// forwards the Rewardful referral UUID to the server, which sets Stripe's client_reference_id.
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { productSeo } from '../../../shared/seo';
import { Icon } from '../../components/icons';
import { ProductCover } from '../../components/MarketplaceBrowser';
import { Alert, Skeleton } from '../../components/ui';
import { api } from '../../lib/api';
import { formatMoney } from '../../lib/format';
import { getRewardfulContext } from '../../lib/rewardful';
import { useSeo } from '../../lib/seo';
import { supabase } from '../../lib/supabase';
import type { ProductRow } from '../../lib/types';

export default function Offer() {
  const { slug } = useParams();
  const [p, setP] = useState<ProductRow | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [email, setEmail] = useState('');

  useEffect(() => {
    supabase.from('products').select('*').eq('slug', slug ?? '').eq('status', 'published').maybeSingle().then(({ data }) => setP((data as ProductRow) ?? null));
  }, [slug]);

  // Sales pages are for customers; canonical points at the page itself without ?via=.
  useSeo(p ? { ...productSeo(p), title: p.marketing_headline || p.name, path: `/offer/${p.slug}` } : { title: 'Offer', noindex: p === null });

  const buy = async () => {
    setBusy(true);
    setError(null);
    try {
      const { referral, affiliateId } = await getRewardfulContext();
      const { url } = await api<{ url: string }>('/api/checkout', {
        body: { slug, ...(referral ? { referral } : {}), ...(referral && affiliateId ? { affiliate: affiliateId } : {}), ...(email ? { email } : {}) },
        auth: false,
      });
      window.location.assign(url);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  if (p === undefined) return <div className="mx-auto max-w-3xl space-y-4" aria-busy="true"><Skeleton className="h-12 w-3/4" /><Skeleton className="aspect-video w-full rounded-3xl" /></div>;
  if (!p) return <div className="mx-auto max-w-lg"><Alert kind="error">This offer is not available.</Alert><Link to="/" className="btn-secondary mt-6">Home</Link></div>;

  const BuyBox = (
    <div className="card space-y-4 p-6">
      <div className="flex items-baseline justify-between gap-3">
        <span className="font-display text-4xl font-extrabold tracking-tight">{formatMoney(p.price_cents, p.currency)}</span>
        <span className="text-xs uppercase tracking-wider text-mist">One-time payment</span>
      </div>
      <div>
        <label className="label" htmlFor="buyer-email">Email for delivery <span className="font-normal text-mist">(optional — you can enter it at checkout)</span></label>
        <input id="buyer-email" type="email" className="input" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
      </div>
      {error && <Alert kind="error">{error}</Alert>}
      <button className="btn-primary w-full py-4 text-base" onClick={() => void buy()} disabled={busy || p.is_sample} aria-busy={busy}>
        {busy ? 'Redirecting to secure checkout…' : p.cta_text || 'Get Instant Access'}
      </button>
      <ul className="space-y-1.5 text-xs text-mist">
        <li className="flex items-center gap-2"><Icon name="shield" className="h-4 w-4 text-white" />Secure payment processed by Stripe</li>
        <li className="flex items-center gap-2"><Icon name="download" className="h-4 w-4 text-white" />Digital delivery by email after payment is confirmed</li>
        <li className="flex items-center gap-2"><Icon name="info" className="h-4 w-4 text-white" />See our <Link className="underline" to="/refund-policy">refund policy</Link></li>
      </ul>
    </div>
  );

  return (
    <article className="mx-auto max-w-6xl">
      {p.is_sample && <div className="mb-6"><Alert kind="warning">This is a sample listing and cannot be purchased.</Alert></div>}
      <header className="mx-auto max-w-4xl text-center">
        <p className="eyebrow">{p.name}</p>
        <h1 className="display mt-4 text-4xl sm:text-5xl lg:text-6xl">{p.marketing_headline || p.name}</h1>
        <p className="mx-auto mt-5 max-w-2xl text-lg text-white/75">{p.transformation_description}</p>
      </header>
      <div className="mt-12 grid gap-10 lg:grid-cols-[1.4fr_1fr] lg:items-start">
        <div className="space-y-10">
          <ProductCover src={p.image_url} name={p.name} className="aspect-[16/10] rounded-3xl" />
          {p.benefits.length > 0 && (
            <section aria-labelledby="o-benefits">
              <h2 id="o-benefits" className="text-2xl font-bold tracking-tight">What you'll get</h2>
              <ul className="mt-5 grid gap-3 sm:grid-cols-2">{p.benefits.map((b) => <li key={b} className="card flex gap-3 p-4 text-sm"><Icon name="check" className="mt-0.5 h-4 w-4 shrink-0 text-white" />{b}</li>)}</ul>
            </section>
          )}
          <section aria-labelledby="o-about"><h2 id="o-about" className="text-2xl font-bold tracking-tight">About</h2><p className="mt-4 whitespace-pre-line leading-relaxed text-white/75">{p.full_description}</p></section>
          {p.target_audience && <section aria-labelledby="o-who"><h2 id="o-who" className="text-2xl font-bold tracking-tight">Who it's for</h2><p className="mt-4 whitespace-pre-line leading-relaxed text-white/75">{p.target_audience}</p></section>}
        </div>
        <aside className="lg:sticky lg:top-24" aria-label="Purchase">{BuyBox}</aside>
      </div>
    </article>
  );
}
