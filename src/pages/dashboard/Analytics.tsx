import { useState } from 'react';
import { Link } from 'react-router-dom';
import { PerformanceChart } from '../../components/PerformanceChart';
import { Alert, EmptyState, PageHeader, Skeleton, Stat } from '../../components/ui';
import { formatMoney } from '../../lib/format';
import { conversionRate, useStats } from './hooks';

const RANGES = [30, 90, 365] as const;

export default function Analytics() {
  const [days, setDays] = useState<(typeof RANGES)[number]>(90);
  const { stats, error } = useStats(days);
  const t = stats?.totals;
  const period = stats?.daily.reduce((a, d) => ({ clicks: a.clicks + d.clicks, unique: a.unique + d.unique_clicks, orders: a.orders + d.orders, commission: a.commission + d.commission_cents }), { clicks: 0, unique: 0, orders: 0, commission: 0 });
  const sk = <Skeleton className="h-7 w-16" />;

  return (
    <div className="space-y-8">
      <PageHeader eyebrow="Performance" title="Analytics" description="Clicks are recorded the moment someone opens your link (bots and link previews are excluded). Sales count only after Stripe confirms payment.">
        <div className="flex rounded-xl border border-line p-0.5" role="group" aria-label="Time range">
          {RANGES.map((r) => (
            <button key={r} type="button" className={`rounded-lg px-3 py-1 text-xs font-semibold ${days === r ? 'bg-accent/25 text-white' : 'text-mist hover:text-white'}`} aria-pressed={days === r} onClick={() => setDays(r)}>{r === 365 ? '12 months' : `${r} days`}</button>
          ))}
        </div>
      </PageHeader>
      {error && <Alert kind="warning">{error}</Alert>}

      <section aria-label="Totals for the selected period" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat icon="link" label="Clicks" value={period ? period.clicks.toLocaleString() : sk} hint={period ? `${period.unique.toLocaleString()} unique` : undefined} />
        <Stat icon="cart" label="Confirmed sales" value={period ? period.orders : sk} hint="Stripe-confirmed purchases" />
        <Stat icon="chart" label="Conversion rate" value={period ? conversionRate(period.orders, period.unique) : sk} hint="Sales ÷ unique clicks" />
        <Stat icon="wallet" label="Commission earned" value={period ? formatMoney(period.commission) : sk} hint="Excludes reversed commissions" />
      </section>

      {stats && <PerformanceChart daily={stats.daily} title="Performance over time" />}

      <section aria-labelledby="pp-title">
        <h2 id="pp-title" className="h2 mb-3">By product (all time)</h2>
        {!stats ? <Skeleton className="h-32 w-full" /> : stats.products.length === 0 ? (
          <EmptyState icon="chart" title="No product data yet" action={<Link className="btn-primary" to="/dashboard/marketplace">Choose a product</Link>}>Select a product and share your link to start collecting data.</EmptyState>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th scope="col">Product</th><th scope="col">Clicks</th><th scope="col">Unique</th><th scope="col">Sales</th><th scope="col">Conversion</th><th scope="col">Referred sales</th><th scope="col">Commission</th></tr></thead>
              <tbody className="divide-y divide-line">
                {stats.products.map((p) => (
                  <tr key={p.product_id}>
                    <td><Link className="hover:text-glow" to={`/dashboard/product/${p.product_id}`}>{p.name}</Link>{!p.selected && <span className="ml-1 text-xs text-mist">(not promoted now)</span>}</td>
                    <td>{p.clicks}</td><td>{p.unique_clicks}</td><td>{p.orders}</td><td>{conversionRate(p.orders, p.unique_clicks)}</td>
                    <td>{formatMoney(p.sales_cents)}</td><td className="font-semibold">{formatMoney(p.commission_cents)}</td>
                  </tr>
                ))}
              </tbody>
              {t && <tfoot><tr className="font-semibold"><td>All products</td><td>{t.clicks}</td><td>{t.unique_clicks}</td><td>{t.orders}</td><td>{conversionRate(t.orders, t.unique_clicks)}</td><td>{formatMoney(t.gross_sales_cents)}</td><td>{formatMoney(t.lifetime_cents)}</td></tr></tfoot>}
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
