import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../../components/icons';
import { ProductCover } from '../../components/MarketplaceBrowser';
import { Alert, CardSkeleton, CopyButton, EmptyState, PageHeader, StatusBadge } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { estimateCommissionCents, formatCommission, formatDate, formatMoney } from '../../lib/format';
import { conversionRate, removeProduct, useProgramSettings, useSelections, useStats } from './hooks';

export default function MyProducts() {
  const { affiliate } = useAuth();
  const settings = useProgramSettings();
  const { rows, active } = useSelections();
  const { stats } = useStats(30);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const max = settings?.max_products_per_affiliate ?? 2;
  const history = rows?.filter((r) => r.enrollment_status !== 'active') ?? [];

  const remove = async (productId: string, name: string) => {
    if (!window.confirm(`Stop promoting ${name}? Your link stops earning new commissions. Past clicks, sales and commissions are kept.`)) return;
    setBusy(productId);
    setError(null);
    try {
      await removeProduct(productId);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div>
      <PageHeader eyebrow="Promotion" title="My Products" description={`You can promote up to ${max} products at a time. Each one has its own tracking link.`}>
        {active && active.length < max && <Link className="btn-primary btn-sm" to="/dashboard/marketplace"><Icon name="plus" className="h-4 w-4" />Add a product</Link>}
      </PageHeader>
      {error && <div className="mb-6"><Alert kind="error">{error}</Alert></div>}
      {affiliate && affiliate.status !== 'active' && <div className="mb-6"><Alert kind="info">Your affiliate account must be active before you can promote products.</Alert></div>}

      <p className="mb-4 text-sm text-mist" role="status">{active ? `${active.length} of ${max} product slots in use` : 'Loading…'}</p>
      {!active ? (
        <div className="grid gap-5 md:grid-cols-2">{Array.from({ length: 2 }).map((_, i) => <CardSkeleton key={i} />)}</div>
      ) : active.length === 0 ? (
        <EmptyState icon="link" title="No products selected yet" action={<Link className="btn-primary" to="/dashboard/marketplace">Browse the marketplace</Link>}>
          Choose a product and we'll create your unique tracking link instantly.
        </EmptyState>
      ) : (
        <ul className="grid gap-5 md:grid-cols-2">
          {active.map((r) => {
            const p = r.products;
            const perf = stats?.products.find((x) => x.product_id === r.product_id);
            return (
              <li key={r.id} className="card flex min-w-0 flex-col p-4">
                <ProductCover src={p?.image_url ?? null} name={p?.name ?? 'Product'} className="aspect-[16/9]" />
                <div className="mt-4 flex items-start justify-between gap-3">
                  <h2 className="font-display text-lg font-semibold leading-snug">{p?.name ?? 'Unavailable product'}</h2>
                  <StatusBadge status={p?.status === 'published' ? 'active' : 'paused'} />
                </div>
                {p && (
                  <p className="mt-1 text-sm text-mist">
                    {formatCommission(p.commission_type, p.commission_value, p.currency)} · est. <span className="text-white">{formatMoney(estimateCommissionCents(p.price_cents, p.commission_type, p.commission_value), p.currency)}</span> per sale on {formatMoney(p.price_cents, p.currency)}
                  </p>
                )}
                {p?.status !== 'published' && <div className="mt-3"><Alert kind="warning">This product is no longer published. Replace it to keep earning.</Alert></div>}
                <div className="mt-4 rounded-xl border border-line bg-night/50 p-3">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-mist">Tracking link</p>
                  <p className="mt-1 truncate font-mono text-xs text-sky" title={r.referral_url ?? ''}>{r.referral_url}</p>
                </div>
                <dl className="mt-3 grid grid-cols-3 gap-2 text-center text-xs">
                  <div className="rounded-lg border border-line p-2"><dt className="text-mist">Clicks</dt><dd className="font-semibold text-white">{perf?.clicks ?? 0}</dd></div>
                  <div className="rounded-lg border border-line p-2"><dt className="text-mist">Sales</dt><dd className="font-semibold text-white">{perf?.orders ?? 0} <span className="font-normal text-mist">({conversionRate(perf?.orders ?? 0, perf?.unique_clicks ?? 0)})</span></dd></div>
                  <div className="rounded-lg border border-line p-2"><dt className="text-mist">Earned</dt><dd className="font-semibold text-white">{formatMoney(perf?.commission_cents ?? 0)}</dd></div>
                </dl>
                <div className="mt-4 grid gap-2">
                  {r.referral_url && <CopyButton text={r.referral_url} label="Copy My Link" copiedLabel="Link copied" className="btn-primary" toastText="Your tracking link is on the clipboard" />}
                  <div className="grid gap-2 sm:grid-cols-2">
                    <Link className="btn-secondary btn-sm" to={`/dashboard/product/${r.product_id}#resources`}>Promotion resources</Link>
                    <button className="btn-ghost btn-sm" disabled={busy === r.product_id} onClick={() => void remove(r.product_id, p?.name ?? 'this product')}>{busy === r.product_id ? 'Removing…' : 'Stop promoting'}</button>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {history.length > 0 && (
        <section aria-labelledby="history-title" className="mt-10">
          <h2 id="history-title" className="h2 mb-3">Previously promoted</h2>
          <p className="mb-3 text-sm text-mist">Your clicks, sales and commissions for these products are kept. Their links no longer earn new commissions.</p>
          <ul className="card divide-y divide-line p-0">
            {history.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
                <span className="text-white">{r.products?.name ?? 'Product'}</span>
                <span className="text-mist">Stopped {formatDate(r.removed_at)}</span>
                <Link className="btn-ghost btn-sm" to={`/dashboard/product/${r.product_id}`}>View</Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      <p className="mt-6 text-xs text-mist">Always share your copied tracking link. Opening the sales page directly does not count as a referral.</p>
    </div>
  );
}
