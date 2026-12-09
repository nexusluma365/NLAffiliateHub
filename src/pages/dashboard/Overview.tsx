import { Link } from 'react-router-dom';
import { PerformanceChart } from '../../components/PerformanceChart';
import { Icon } from '../../components/icons';
import { Alert, CopyButton, EmptyState, PageHeader, Skeleton, Stat, StatusBadge } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { formatDate, formatMoney } from '../../lib/format';
import { buildActivity, conversionRate, useCommissions, usePayouts, useSelections, useStats } from './hooks';

export default function Overview() {
  const { profile, affiliate } = useAuth();
  const { stats, error, updatedAt } = useStats(365);
  const { rows: commissions } = useCommissions();
  const payouts = usePayouts();
  const { active } = useSelections();
  const activity = buildActivity(stats, commissions, payouts);
  const t = stats?.totals;
  const sk = <Skeleton className="h-7 w-20" />;
  const money = (v: number | undefined) => (t ? formatMoney(v ?? 0) : sk);

  return (
    <div className="space-y-8">
      <PageHeader eyebrow="Affiliate dashboard" title={`Welcome back${profile?.full_name ? `, ${profile.full_name.split(' ')[0]}` : ''}.`}
        description={<>Your affiliate ID is <span className="font-mono text-white">{affiliate?.public_id ?? '…'}</span>. Every number below comes from recorded clicks and Stripe-confirmed purchases.</>} />
      {error && <Alert kind="warning">{error}</Alert>}
      {affiliate?.status === 'active' && affiliate.payout_method === 'none' && (
        <Alert kind="warning">Choose how you want to be paid so approved commissions can be sent to you. <Link className="font-semibold underline" to="/dashboard/payouts">Set up payouts</Link></Alert>
      )}

      {active && active.length === 0 && affiliate?.status === 'active' && (
        <EmptyState icon="link" title="Choose your first product" action={<Link className="btn-primary" to="/dashboard/marketplace">Browse products</Link>}>
          Pick up to two products to promote. Your unique tracking links are created instantly.
        </EmptyState>
      )}

      {active && active.length > 0 && (
        <section aria-labelledby="links-title" className="grid gap-4 md:grid-cols-2">
          <h2 id="links-title" className="sr-only">Your tracking links</h2>
          {active.map((s) => (
            <div key={s.id} className="card flex min-w-0 flex-col gap-3 p-4">
              <div className="flex items-start justify-between gap-3">
                <Link to={`/dashboard/product/${s.product_id}`} className="font-semibold text-white hover:text-glow">{s.products?.name ?? 'Product'}</Link>
                <StatusBadge status="active" />
              </div>
              <p className="truncate rounded-lg border border-line bg-night/50 px-3 py-2 font-mono text-xs text-sky" title={s.referral_url ?? ''}>{s.referral_url}</p>
              {s.referral_url && <CopyButton text={s.referral_url} label="Copy link" copiedLabel="Link copied" className="btn-primary btn-sm" toastText="Your tracking link is on the clipboard" />}
            </div>
          ))}
        </section>
      )}

      <section aria-labelledby="traffic-title">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 id="traffic-title" className="h2">Traffic &amp; sales</h2>
          <p className="flex items-center gap-2 text-xs text-mist"><span className="h-2 w-2 animate-pulse rounded-full bg-emerald-400" aria-hidden />Live · updated {updatedAt ? updatedAt.toLocaleTimeString() : '…'}</p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Stat icon="link" label="Total clicks" value={t ? t.clicks.toLocaleString() : sk} hint="Live click activity (bots excluded)" />
          <Stat icon="users" label="Unique clicks" value={t ? t.unique_clicks.toLocaleString() : sk} hint="One per visitor per product per day" />
          <Stat icon="cart" label="Confirmed sales" value={t ? t.orders.toLocaleString() : sk} hint={t ? `Payment confirmed by Stripe${t.refunded_orders ? ` · ${t.refunded_orders} refunded` : ''}` : undefined} />
          <Stat icon="chart" label="Conversion rate" value={t ? conversionRate(t.orders, t.unique_clicks) : sk} hint="Sales ÷ unique clicks" />
        </div>
      </section>

      <section aria-labelledby="earnings-title">
        <h2 id="earnings-title" className="h2 mb-3">Earnings</h2>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          <Stat icon="sparkle" label="Gross referred sales" value={money(t?.gross_sales_cents)} hint="Excludes tax and refunded sales" />
          <Stat icon="clock" label="Pending commissions" value={money(t?.pending_cents)} hint="Inside the refund holding period" />
          <Stat icon="check" label="Approved — available" value={money(t?.available_cents)} hint={t && t.scheduled_cents ? `${formatMoney(t.scheduled_cents)} in a payout being processed` : 'Included in the next payout'} />
          <Stat icon="wallet" label="Paid out" value={money(t?.paid_cents)} hint="Sent to your payout account" />
          <Stat icon="refresh" label="Reversed" value={money(t?.reversed_cents)} hint="Refunds and chargebacks" />
          <Stat icon="sparkle" label="Lifetime earnings" value={money(t?.lifetime_cents)} hint="All commissions not reversed" />
        </div>
      </section>

      {stats && <PerformanceChart daily={stats.daily} title="Performance over time" />}

      {stats && stats.products.length > 0 && (
        <section aria-labelledby="perf-title">
          <h2 id="perf-title" className="h2 mb-3">Product performance</h2>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th scope="col">Product</th><th scope="col">Clicks</th><th scope="col">Unique</th><th scope="col">Sales</th><th scope="col">Conversion</th><th scope="col">Referred sales</th><th scope="col">Commission</th></tr></thead>
              <tbody className="divide-y divide-line">
                {stats.products.map((p) => (
                  <tr key={p.product_id}>
                    <td><Link className="hover:text-glow" to={`/dashboard/product/${p.product_id}`}>{p.name}</Link> {!p.selected && <span className="text-xs text-mist">(no longer promoted)</span>}</td>
                    <td>{p.clicks}</td><td>{p.unique_clicks}</td><td>{p.orders}</td><td>{conversionRate(p.orders, p.unique_clicks)}</td>
                    <td>{formatMoney(p.sales_cents)}</td><td className="font-semibold">{formatMoney(p.commission_cents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section aria-labelledby="activity-title">
        <h2 id="activity-title" className="h2 mb-4">Recent activity</h2>
        {!activity ? (
          <div className="space-y-2">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-12 w-full" />)}</div>
        ) : activity.length === 0 ? (
          <EmptyState icon="clock" title="No activity yet" action={<Link className="btn-primary" to="/dashboard/marketplace">Choose a product</Link>}>
            Share your tracking link. Clicks appear here within seconds; purchases appear once Stripe confirms the payment.
          </EmptyState>
        ) : (
          <ul className="card divide-y divide-line p-0">
            {activity.map((a) => (
              <li key={a.id} className="flex items-start justify-between gap-3 p-4">
                <div className="flex min-w-0 items-start gap-3">
                  <Icon name={a.kind === 'click' ? 'link' : a.kind === 'payout' ? 'wallet' : a.kind === 'reversed' ? 'refresh' : 'cart'} className={`mt-0.5 h-4 w-4 shrink-0 ${a.kind === 'click' ? 'text-mist' : 'text-white'}`} />
                  <div className="min-w-0">
                    <p className="truncate text-sm text-white">{a.product ? <>{a.product} · </> : null}<span className={a.kind === 'click' ? 'text-mist' : ''}>{a.text}</span></p>
                    <p className="text-xs text-mist">{formatDate(a.date)}{a.kind === 'click' ? ' · click (not a sale)' : ''}</p>
                  </div>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  {a.amountCents != null && <span className="text-sm font-semibold">{formatMoney(a.amountCents, a.currency)}</span>}
                  {a.kind !== 'click' && <StatusBadge status={a.status} />}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
