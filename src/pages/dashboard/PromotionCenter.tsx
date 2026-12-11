import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { COMMISSION_STATUS_LABELS } from '../../../shared/commissionStatus';
import { Icon } from '../../components/icons';
import { ProductCover } from '../../components/MarketplaceBrowser';
import { Alert, Badge, CommissionBadge, CopyButton, EmptyState, PageHeader, Skeleton, Stat, Tabs } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { estimateCommissionCents, formatBytes, formatCommission, formatDate, formatMoney } from '../../lib/format';
import { forgetProduct } from '../../lib/selection';
import { useSiteContent } from '../../lib/siteContent';
import { supabase } from '../../lib/supabase';
import type { AssetRow, ProductRow } from '../../lib/types';
import { conversionRate, removeProduct, selectProduct, sumBy, useCommissions, useProgramSettings, useSelections, useStats } from './hooks';

const UUID = /^[0-9a-f-]{36}$/i;
const publicUrl = (key: string) => {
  const base = import.meta.env.VITE_R2_PUBLIC_BASE_URL?.replace(/\/$/, '');
  return base ? `${base}/${key.split('/').map(encodeURIComponent).join('/')}` : null;
};

export default function PromotionCenter() {
  const { id = '' } = useParams();
  const { affiliate } = useAuth();
  const { program } = useSiteContent();
  const settings = useProgramSettings();
  const { rows: selections, active } = useSelections();
  const { stats } = useStats(30);
  const { rows: allCommissions } = useCommissions();
  const [product, setProduct] = useState<ProductRow | null | undefined>(undefined);
  const [promoAssets, setPromoAssets] = useState<AssetRow[]>([]);
  const [notice, setNotice] = useState<{ kind: 'error' | 'warning' | 'info' | 'success'; text: string } | null>(null);
  const [working, setWorking] = useState(false);
  const [replaceId, setReplaceId] = useState('');

  useEffect(() => {
    if (!UUID.test(id)) return setProduct(null);
    forgetProduct();
    (async () => {
      const { data } = await supabase.from('products').select('*').eq('id', id).maybeSingle();
      setProduct((data as ProductRow) ?? null);
      if (!data) return;
      const assets = await supabase.from('product_assets').select('*').eq('product_id', id).in('asset_type', ['promo_image', 'marketing_resource']);
      setPromoAssets((assets.data as AssetRow[]) ?? []);
    })();
  }, [id]);

  const enrollment = selections?.find((s) => s.product_id === id) ?? null;
  const isActive = enrollment?.enrollment_status === 'active';
  const max = settings?.max_products_per_affiliate ?? 2;
  const others = (active ?? []).filter((s) => s.product_id !== id);
  const full = others.length >= max;
  const commissions = (allCommissions ?? []).filter((c) => c.product_id === id);
  const perf = stats?.products.find((p) => p.product_id === id);

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setWorking(true);
    setNotice(null);
    try {
      await fn();
      setNotice({ kind: 'success', text: ok });
    } catch (e) {
      setNotice({ kind: 'error', text: (e as Error).message });
    } finally {
      setWorking(false);
    }
  };
  const promote = () => run(() => selectProduct(id, full ? replaceId : undefined), 'Your tracking link is ready. Copy it below and start sharing.');
  const stop = () => {
    if (!window.confirm('Stop promoting this product? Your link stops earning new commissions. Past clicks, sales and commissions are kept.')) return;
    void run(() => removeProduct(id), 'You stopped promoting this product. Your history is kept.');
  };

  if (product === undefined)
    return <div className="space-y-6" aria-busy="true"><Skeleton className="h-28 w-full rounded-2xl" /><Skeleton className="h-40 w-full rounded-2xl" /><Skeleton className="h-64 w-full rounded-2xl" /></div>;
  if (product === null) return <Alert kind="error">This product is not available for promotion.</Alert>;

  const link = isActive ? enrollment?.referral_url ?? null : null;
  const withLink = (t: string) => t.replace(/\{\{\s*link\s*\}\}/g, link ?? '[your link]');
  const est = estimateCommissionCents(product.price_cents, product.commission_type, product.commission_value);
  const images = [
    ...(product.promo_image_url ? [{ id: 'promo', name: 'Promotional image', url: product.promo_image_url, size: null as number | null, mime: 'image/*' }] : []),
    ...promoAssets.map((a) => ({ id: a.id, name: a.file_name, url: publicUrl(a.storage_key), size: a.file_size, mime: a.mime_type })),
  ];

  const tabs = [
    {
      id: 'social', label: 'Social Media', count: product.social_captions.length,
      content: product.social_captions.length ? (
        <ul className="grid gap-3 md:grid-cols-2">{product.social_captions.map((c, i) => (
          <li key={i} className="card flex flex-col gap-3 p-4"><p className="flex-1 whitespace-pre-line text-sm text-white/90">{withLink(c)}</p><CopyButton text={withLink(c)} label="Copy caption" /></li>
        ))}</ul>
      ) : <Empty text="No social captions have been provided for this product yet." />,
    },
    {
      id: 'email', label: 'Email', count: product.email_templates.length,
      content: product.email_templates.length ? (
        <div className="space-y-4">{product.email_templates.map((t, i) => (
          <article key={i} className="card p-5">
            <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs uppercase tracking-wider text-mist">Subject</p><h3 className="mt-1 font-semibold text-white">{t.subject}</h3></div><CopyButton text={`Subject: ${t.subject}\n\n${withLink(t.body)}`} label="Copy email" /></div>
            <pre className="mt-4 whitespace-pre-wrap rounded-xl border border-line bg-night/50 p-4 font-sans text-sm leading-relaxed text-white/85">{withLink(t.body)}</pre>
          </article>
        ))}</div>
      ) : <Empty text="No email templates have been provided for this product yet." />,
    },
    {
      id: 'headlines', label: 'Headlines', count: [product.marketing_headline, product.transformation_description].filter(Boolean).length,
      content: (
        <ul className="space-y-3">{[product.marketing_headline, product.transformation_description, product.short_description].filter(Boolean).map((h, i) => (
          <li key={i} className="card flex items-center justify-between gap-3 p-4"><p className="font-medium text-white">{h}</p><CopyButton text={h!} /></li>
        ))}</ul>
      ),
    },
    {
      id: 'images', label: 'Images', count: images.length,
      content: images.length ? (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{images.map((im) => (
          <li key={im.id} className="card p-3">
            {im.url && im.mime.startsWith('image') ? <img src={im.url} alt={im.name} className="aspect-video w-full rounded-lg object-cover" loading="lazy" /> : <div className="flex aspect-video items-center justify-center rounded-lg bg-white/5"><Icon name="image" className="h-8 w-8 text-mist" /></div>}
            <div className="mt-3 flex items-center justify-between gap-2"><span className="truncate text-sm">{im.name}{im.size ? <span className="text-mist"> · {formatBytes(im.size)}</span> : null}</span>
              {im.url && <a className="btn-secondary btn-sm" href={im.url} download target="_blank" rel="noopener noreferrer"><Icon name="download" className="h-4 w-4" />Download</a>}</div>
          </li>
        ))}</ul>
      ) : <Empty text="No promotional images or resources have been uploaded for this product yet." />,
    },
    {
      id: 'details', label: 'Product Details',
      content: (
        <div className="grid gap-5 lg:grid-cols-2">
          <div className="card space-y-3 p-5 text-sm">
            <p className="whitespace-pre-line leading-relaxed text-white/85">{product.full_description || product.short_description}</p>
            {product.target_audience && <p><span className="font-semibold text-white">Target audience: </span><span className="text-mist">{product.target_audience}</span></p>}
          </div>
          <div className="space-y-5">
            {product.benefits.length > 0 && <div className="card p-5"><h3 className="text-sm font-semibold">Benefits</h3><ul className="mt-3 space-y-2 text-sm text-mist">{product.benefits.map((b) => <li key={b} className="flex gap-2"><Icon name="check" className="mt-0.5 h-4 w-4 text-white" />{b}</li>)}</ul></div>}
            {product.affiliate_instructions && <div className="card p-5"><h3 className="text-sm font-semibold">Instructions from Nexus Luma</h3><p className="mt-2 whitespace-pre-line text-sm text-mist">{product.affiliate_instructions}</p></div>}
          </div>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-8">
      <nav aria-label="Breadcrumb" className="text-sm text-mist"><Link to="/dashboard/my-products" className="hover:text-white">My Products</Link> <span aria-hidden>/</span> <span className="text-white/90">{product.name}</span></nav>

      {/* HEADER */}
      <header className="card flex flex-col gap-5 p-5 sm:flex-row sm:items-center">
        <ProductCover src={product.image_url} name={product.name} className="aspect-[16/10] w-full sm:w-48 sm:shrink-0" />
        <div className="min-w-0 flex-1">
          <PageHeader eyebrow="Promotion center" title={product.name} />
          <div className="-mt-5 flex flex-wrap gap-2 text-sm">
            <Badge tone="sky">{formatCommission(product.commission_type, product.commission_value, product.currency)}</Badge>
            <Badge>Price {formatMoney(product.price_cents, product.currency)}</Badge>
            <Badge tone="indigo">Est. {formatMoney(est, product.currency)} per sale</Badge>
          </div>
        </div>
      </header>
      {notice && <Alert kind={notice.kind}>{notice.text}</Alert>}
      {product.status !== 'published' && <Alert kind="warning">This product is no longer published. Pause your promotion.</Alert>}

      {/* SECTION 1 — LINK */}
      <section aria-labelledby="link-title" className="relative overflow-hidden rounded-2xl border border-glow/25 bg-gradient-to-br from-accent/20 via-white/[0.03] to-transparent p-5 sm:p-6">
        <h2 id="link-title" className="eyebrow">Your affiliate link</h2>
        {link ? (
          <>
            <div className="mt-4 flex flex-col gap-2 lg:flex-row">
              <label htmlFor="ref-link" className="sr-only">Your tracking link</label>
              <input id="ref-link" readOnly className="input flex-1 font-mono text-[13px] text-sky" value={link} onFocus={(e) => e.currentTarget.select()} />
              <div className="flex flex-col gap-2 sm:flex-row">
                <CopyButton text={link} label="Copy Link" copiedLabel="Copied" className="btn-primary flex-1 lg:flex-none" toastText="Your tracking link is on the clipboard" />
                <a className="btn-secondary flex-1 lg:flex-none" href={product.sales_page_url ?? `/offer/${product.slug}`} target="_blank" rel="noopener noreferrer">Preview Sales Page <Icon name="external" className="h-4 w-4" /><span className="sr-only">(opens in a new tab, untracked)</span></a>
              </div>
            </div>
            <p className="mt-3 text-xs text-mist">
              Affiliate ID <span className="font-mono text-white">{affiliate?.public_id}</span>. Visitors who click your link are credited to you for {settings?.attribution_window_days ?? 30} days (last click wins).
              “Preview Sales Page” opens the page without your tracking so your own visits don't count.
            </p>
            <button className="btn-ghost btn-sm mt-3 px-0 text-red-200" disabled={working} onClick={stop}>Stop promoting this product</button>
          </>
        ) : product.is_sample ? (
          <div className="mt-4"><Alert kind="info">Sample listings cannot be promoted.</Alert></div>
        ) : product.status !== 'published' ? (
          <div className="mt-4"><Alert kind="info">This product is not available for new promotions.</Alert></div>
        ) : affiliate?.status !== 'active' ? (
          <div className="mt-4"><Alert kind="info">Your affiliate account must be active before you can promote products.</Alert></div>
        ) : (
          <div className="mt-4 space-y-3">
            <p className="text-sm text-white/85">
              You can promote up to {max} products at a time ({others.length} of {max} selected).
              {enrollment?.enrollment_status === 'removed' && ' You promoted this product before — your history is kept.'}
            </p>
            {full && (
              <div className="max-w-md">
                <label htmlFor="replace" className="label">Both slots are in use. Replace:</label>
                <select id="replace" className="input" value={replaceId} onChange={(e) => setReplaceId(e.target.value)}>
                  <option value="">Choose a product to replace…</option>
                  {others.map((o) => <option key={o.product_id} value={o.product_id}>{o.products?.name ?? 'Product'}</option>)}
                </select>
                <p className="mt-1 text-xs text-mist">The replaced product's past clicks, sales and commissions are kept.</p>
              </div>
            )}
            <button className="btn-primary" disabled={working || !settings || (full && !replaceId)} aria-busy={working} onClick={() => void promote()}>
              {working ? 'Creating your link…' : full ? 'Replace and promote this product' : 'Promote this product'}
            </button>
          </div>
        )}
      </section>

      {/* SECTION 2 — MATERIALS */}
      <section id="resources" aria-labelledby="materials-title">
        <h2 id="materials-title" className="h2 mb-4">Ready-to-use marketing materials</h2>
        <Tabs tabs={tabs} />
      </section>

      {/* SECTION 3 — PERFORMANCE */}
      <section aria-labelledby="perf-title">
        <h2 id="perf-title" className="h2 mb-4">Product performance</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label="Clicks" value={stats ? perf?.clicks ?? 0 : <Skeleton className="h-7 w-10" />} hint={stats ? `${perf?.unique_clicks ?? 0} unique` : undefined} />
          <Stat label="Confirmed sales" value={stats ? perf?.orders ?? 0 : <Skeleton className="h-7 w-10" />} hint="Payment confirmed by Stripe" />
          <Stat label="Conversion rate" value={stats ? conversionRate(perf?.orders ?? 0, perf?.unique_clicks ?? 0) : <Skeleton className="h-7 w-10" />} />
          <Stat label="Referred sales" value={formatMoney(perf?.sales_cents ?? 0, product.currency)} />
          <Stat label="Pending" value={formatMoney(sumBy(commissions, 'pending'), product.currency)} hint={COMMISSION_STATUS_LABELS.pending} />
          <Stat label="Approved" value={formatMoney(sumBy(commissions, ['approved', 'scheduled']), product.currency)} hint="Available or in a payout" />
          <Stat label="Paid" value={formatMoney(sumBy(commissions, 'paid'), product.currency)} hint={COMMISSION_STATUS_LABELS.paid} />
          <Stat label="Reversed" value={formatMoney(commissions.reduce((a, c) => a + c.original_amount_cents - c.amount_cents, 0), product.currency)} hint="Refunds and chargebacks" />
        </div>
        {!allCommissions ? <Skeleton className="mt-4 h-24 w-full" /> : commissions.length === 0 ? (
          <p className="mt-4 text-sm text-mist">No sales for this product yet. Share your link — confirmed purchases appear here automatically.</p>
        ) : (
          <div className="table-wrap mt-4">
            <table className="table">
              <caption className="sr-only">My sales and commissions for this product</caption>
              <thead><tr><th scope="col">Sale date</th><th scope="col">Sale amount</th><th scope="col">Rate</th><th scope="col">Commission</th><th scope="col">Status</th></tr></thead>
              <tbody className="divide-y divide-line">
                {commissions.map((c) => (
                  <tr key={c.id}>
                    <td className="whitespace-nowrap text-mist">{formatDate(c.created_at)}</td>
                    <td>{formatMoney(c.basis_cents, c.currency)}</td>
                    <td className="text-mist">{formatCommission(c.commission_type, c.commission_value, c.currency)}</td>
                    <td className="font-semibold">{formatMoney(c.amount_cents, c.currency)}{c.amount_cents !== c.original_amount_cents && <span className="ml-1 text-xs font-normal text-mist line-through">{formatMoney(c.original_amount_cents, c.currency)}</span>}</td>
                    <td><CommissionBadge status={c.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* SECTION 4 — GUIDELINES */}
      <section aria-labelledby="guide-title" className="grid gap-5 lg:grid-cols-2">
        <h2 id="guide-title" className="h2 lg:col-span-2">Affiliate guidelines</h2>
        <div className="card p-5">
          <h3 className="flex items-center gap-2 font-semibold"><Icon name="check" className="h-4 w-4 text-emerald-300" />Approved promotional claims</h3>
          {product.approved_claims.length ? (
            <ul className="mt-3 space-y-2 text-sm text-white/85">{product.approved_claims.map((c) => <li key={c} className="flex items-start justify-between gap-3"><span>{c}</span><CopyButton text={c} label="Copy" className="btn-ghost btn-sm shrink-0" /></li>)}</ul>
          ) : <p className="mt-3 text-sm text-mist">No specific outcome claims are approved for this product. Describe it using the product details only.</p>}
        </div>
        <div className="card p-5">
          <h3 className="flex items-center gap-2 font-semibold"><Icon name="x" className="h-4 w-4 text-red-300" />Prohibited tactics</h3>
          <ul className="mt-3 list-disc space-y-1.5 pl-5 text-sm text-mist">
            <li>Income, results or earnings guarantees, or claims not listed as approved</li>
            <li>Spam, unsolicited messages, or misleading ads</li>
            <li>Bidding on Nexus Luma brand terms; coupon or cashback site abuse</li>
            <li>Buying through your own link (self-referrals)</li>
          </ul>
        </div>
        <div className="card p-5">
          <h3 className="flex items-center gap-2 font-semibold"><Icon name="megaphone" className="h-4 w-4 text-white" />Disclosure requirement</h3>
          <p className="mt-3 text-sm text-mist">Clearly disclose your affiliate relationship wherever you share your link — for example: “I earn a commission if you buy through my link.”</p>
          <CopyButton text="I earn a commission if you buy through my link." label="Copy disclosure" className="btn-ghost btn-sm mt-2 px-0" />
        </div>
        <div className="card p-5">
          <h3 className="flex items-center gap-2 font-semibold"><Icon name="wallet" className="h-4 w-4 text-white" />Commission terms & refunds</h3>
          <p className="mt-3 text-sm text-mist">{product.commission_display || `${formatCommission(product.commission_type, product.commission_value, product.currency)} on qualifying sales.`}</p>
          <p className="mt-2 text-sm text-mist">{program.commission_note} Refunded or charged-back sales reverse the related commission. See the <Link className="underline" to="/affiliate-agreement">Affiliate Agreement</Link>.</p>
        </div>
      </section>
      <p className="text-xs text-mist">Product files are delivered only to paying customers and are not available to affiliates.</p>
    </div>
  );
}

function Empty({ text }: { text: string }) {
  return <EmptyState icon="box" title="Nothing here yet">{text}</EmptyState>;
}

