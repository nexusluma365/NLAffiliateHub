import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { productSeo } from '../../../shared/seo';
import { Icon } from '../../components/icons';
import { PublicPage } from '../../components/layouts';
import { ProductCover } from '../../components/MarketplaceBrowser';
import { Alert, Badge, Skeleton } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { estimateCommissionCents, formatCommission, formatMoney } from '../../lib/format';
import { useSeo } from '../../lib/seo';
import { useSiteContent } from '../../lib/siteContent';
import { supabase } from '../../lib/supabase';
import type { ProductRow } from '../../lib/types';

type Row = ProductRow & { product_categories: { name: string } | null };

export default function ProductDetail() {
  const { slug } = useParams();
  const { affiliate } = useAuth();
  const { program } = useSiteContent();
  const [p, setP] = useState<Row | null | undefined>(undefined);
  const [assetCount, setAssetCount] = useState(0);

  useEffect(() => {
    setP(undefined);
    supabase.from('products').select('*, product_categories(name)').eq('slug', slug ?? '').eq('status', 'published').maybeSingle()
      .then(async ({ data }) => {
        setP((data as Row) ?? null);
        if (data) {
          const { count } = await supabase.from('product_assets').select('id', { count: 'exact', head: true }).eq('product_id', data.id).in('asset_type', ['promo_image', 'marketing_resource']);
          setAssetCount(count ?? 0);
        }
      });
  }, [slug]);

  useSeo(p ? productSeo(p) : { title: 'Affiliate opportunity', noindex: p === null });

  if (p === undefined)
    return (
      <PublicPage>
        <div className="grid gap-10 lg:grid-cols-[1.4fr_1fr]" aria-busy="true"><Skeleton className="aspect-[16/10] w-full rounded-3xl" /><div className="space-y-4"><Skeleton className="h-10 w-3/4" /><Skeleton className="h-48 w-full rounded-2xl" /></div></div>
      </PublicPage>
    );
  if (p === null)
    return (
      <PublicPage narrow>
        <Alert kind="error">This product is not available.</Alert>
        <Link to="/marketplace" className="btn-secondary mt-6">Back to marketplace</Link>
      </PublicPage>
    );

  const est = estimateCommissionCents(p.price_cents, p.commission_type, p.commission_value);
  const resources = [
    p.email_templates.length && `${p.email_templates.length} email template${p.email_templates.length > 1 ? 's' : ''}`,
    p.social_captions.length && `${p.social_captions.length} social caption${p.social_captions.length > 1 ? 's' : ''}`,
    p.marketing_headline && 'Marketing headline',
    (assetCount || p.promo_image_url) && `${assetCount + (p.promo_image_url ? 1 : 0)} promotional image/resource file${assetCount + (p.promo_image_url ? 1 : 0) > 1 ? 's' : ''}`,
    p.approved_claims.length && `${p.approved_claims.length} approved marketing claim${p.approved_claims.length > 1 ? 's' : ''}`,
  ].filter(Boolean) as string[];

  return (
    <PublicPage>
      <nav aria-label="Breadcrumb" className="mb-6 text-sm text-mist"><Link to="/marketplace" className="hover:text-white">Marketplace</Link> <span aria-hidden>/</span> <span className="text-white/90">{p.name}</span></nav>
      <div className="grid gap-10 lg:grid-cols-[1.45fr_1fr] lg:gap-14">
        <article className="min-w-0 space-y-10">
          <ProductCover src={p.image_url} name={p.name} category={p.product_categories?.name} className="aspect-[16/10] rounded-3xl" />
          <header>
            <div className="flex flex-wrap gap-2">
              {p.product_categories && <Badge tone="sky">{p.product_categories.name}</Badge>}
              {p.featured && <Badge tone="indigo">Featured</Badge>}
              {p.is_sample && <Badge tone="amber">Sample listing</Badge>}
            </div>
            <h1 className="display mt-4 text-3xl normal-case sm:text-5xl">{p.name}</h1>
            <p className="mt-4 text-lg leading-relaxed text-white/90">{p.transformation_description || p.short_description}</p>
          </header>
          {p.benefits.length > 0 && (
            <section aria-labelledby="pd-benefits">
              <h2 id="pd-benefits" className="eyebrow">Transformation & benefits</h2>
              <ul className="mt-4 grid gap-3 sm:grid-cols-2">
                {p.benefits.map((b) => <li key={b} className="card flex gap-3 p-4 text-sm text-white/90"><Icon name="check" className="mt-0.5 h-4 w-4 shrink-0 text-white" />{b}</li>)}
              </ul>
            </section>
          )}
          <section aria-labelledby="pd-about">
            <h2 id="pd-about" className="eyebrow">About the product</h2>
            <p className="mt-4 whitespace-pre-line leading-relaxed text-mist">{p.full_description || p.short_description}</p>
          </section>
          {p.target_audience && (
            <section aria-labelledby="pd-aud"><h2 id="pd-aud" className="eyebrow">Who it's for</h2><p className="mt-4 whitespace-pre-line leading-relaxed text-mist">{p.target_audience}</p></section>
          )}
          {(p.promo_description || p.marketing_headline) && (
            <section aria-labelledby="pd-pos" className="card p-6">
              <h2 id="pd-pos" className="eyebrow">Promotional positioning</h2>
              {p.marketing_headline && <p className="mt-4 font-display text-xl font-semibold text-white">“{p.marketing_headline}”</p>}
              {p.promo_description && <p className="mt-3 whitespace-pre-line text-sm leading-relaxed text-mist">{p.promo_description}</p>}
            </section>
          )}
          <section aria-labelledby="pd-details">
            <h2 id="pd-details" className="eyebrow">Product details</h2>
            <dl className="mt-4 grid gap-px overflow-hidden rounded-2xl border border-line bg-line text-sm sm:grid-cols-2">
              {[
                ['Format', 'Digital download'],
                ['Delivery', 'Secure link after payment is confirmed'],
                ['Download access', p.max_downloads ? `Up to ${p.max_downloads} downloads` : 'Repeat downloads allowed'],
                ['Access period', p.access_days ? `${p.access_days} days` : 'No expiry'],
              ].map(([k, v]) => <div key={k} className="bg-night/90 p-4"><dt className="text-mist">{k}</dt><dd className="mt-1 text-white">{v}</dd></div>)}
            </dl>
          </section>
        </article>

        <aside className="lg:sticky lg:top-24 lg:self-start" aria-label="Commission and actions">
          <div className="card space-y-6 p-6">
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-xl border border-line bg-night/40 p-4"><div className="text-xs uppercase tracking-wider text-mist">Retail price</div><div className="mt-1 font-display text-2xl font-semibold">{formatMoney(p.price_cents, p.currency)}</div></div>
              <div className="rounded-xl border border-line bg-night/40 p-4"><div className="text-xs uppercase tracking-wider text-mist">Commission</div><div className="mt-1 font-display text-2xl font-semibold">{formatCommission(p.commission_type, p.commission_value, p.currency).replace(' per sale', '')}</div></div>
            </div>
            <div className="rounded-xl border border-glow/30 bg-gradient-to-br from-accent/20 to-transparent p-4">
              <div className="text-xs uppercase tracking-wider text-glow">Estimated gross commission per qualifying sale</div>
              <div className="mt-1 font-display text-4xl font-bold text-white">{formatMoney(est, p.currency)}</div>
              {p.commission_display && <p className="mt-2 text-sm text-white/85">{p.commission_display}</p>}
              <p className="mt-2 text-xs leading-relaxed text-mist">{program.commission_note}</p>
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">Promotional resources included</h2>
              {resources.length ? (
                <ul className="mt-3 space-y-2 text-sm text-mist">{resources.map((r) => <li key={r} className="flex items-center gap-2"><Icon name="check" className="h-4 w-4 text-white" />{r}</li>)}<li className="flex items-center gap-2"><Icon name="check" className="h-4 w-4 text-white" />Unique tracked link</li></ul>
              ) : (
                <p className="mt-2 text-sm text-mist">A unique tracked link. Additional materials will appear in your promotion center when available.</p>
              )}
            </div>
            <div className="grid gap-2">
              {p.is_sample ? (
                <button className="btn-secondary" disabled>Not yet available</button>
              ) : affiliate ? (
                <Link className="btn-primary py-3.5 text-base" to={`/dashboard/product/${p.id}`}>Access My Promo Link</Link>
              ) : (
                <Link className="btn-primary py-3.5 text-base" to={`/affiliate/signup?product=${p.id}`}>Start Promoting This Product</Link>
              )}
              {!p.is_sample && (
                <a className="btn-secondary" href={p.sales_page_url ?? `/offer/${p.slug}`} target="_blank" rel="noopener noreferrer">Preview Sales Page <Icon name="external" className="h-4 w-4" /><span className="sr-only">(opens in a new tab)</span></a>
              )}
              {!affiliate && !p.is_sample && <p className="text-center text-xs text-mist">Already an affiliate? <Link className="text-glow hover:underline" to={`/affiliate/login?product=${p.id}`}>Log in</Link></p>}
            </div>
            <p className="border-t border-line pt-4 text-xs text-mist">Affiliates promote the offer; they never receive the paid product files. See the <Link className="underline" to="/affiliate-agreement">Affiliate Agreement</Link> for eligibility, refund and payout rules.</p>
          </div>
        </aside>
      </div>
    </PublicPage>
  );
}
