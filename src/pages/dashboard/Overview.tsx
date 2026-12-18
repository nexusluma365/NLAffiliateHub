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
  const activity = buildActivity(stats, commissions, payouts)?.filter((a) => a.kind !== 'click') ?? null;
  const t = stats?.totals;
  const sk = <Skeleton className="h-7 w-20" />;
  const money = (v: number | undefined) => (t ? formatMoney(v ?? 0) : sk);

  return (
    <div className="space-y-8">
      <PageHeader eyebrow="Affiliate dashboard" title={`Welcome back${profile?.full_name ? `, ${profile.full_name.split(' ')[0]}` : ''}.`}
        description={<>Your affiliate ID is <span className="font-mono text-white">{affiliate?.public_id ?? '…'}</span>. Sales count only after Stripe confirms the payment.</>} />
      {error && <Alert kind="warning">{error}</Alert>}
      {affiliate?.status === 'active' && affiliate.payout_method === 'none' && (
        <Alert kind="warning">Choose how you want to be paid so approved commissions can be sent to you. <Link className="font-semibold underline" to="/dashboard/settings#payouts">Set up payouts</Link></Alert>
      )}

      {active && active.length === 0 && affiliate?.status === 'active' && (
        <EmptyState icon="link" title="Choose your first product" action={<Link className="btn-primary" to="/dashboard/my-products#choose">Choose products</Link>}>
          Pick up to two products to promote. Your unique tracking links are created instantly.
        </EmptyState>
      )}

      <section aria-labelledby="earnings-title">
        <h2 id="earnings-title" className="sr-only">Your earnings at a glance</h2>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Stat icon="cart" label="Attributed sales" value={t ? t.orders.toLocaleString() : sk} hint={t ? `${t.clicks.toLocaleString()} clicks · ${conversionRate(t.orders, t.unique_clicks)} conversion` : undefined} />
          <Stat icon="sparkle" label="Total earned" value={money(t?.lifetime_cents)} hint="All commissions not refunded or reversed" />
          <Stat icon="clock" label="Pending" value={money(t?.pending_cents)} hint={t && (t.approved_cents + t.scheduled_cents) > 0 ? `${formatMoney(t.approved_cents + t.scheduled_cents)} approved, awaiting payout` : 'Inside the refund window'} />
          <Stat icon="wallet" label="Paid" value={money(t?.paid_cents)} hint="Sent to your payout account" />
        </div>
        <p className="mt-2 flex items-center gap-2 text-xs text-mist"><span className="h-2 w-2 animate-pulse rounded-full bg-emerald-400" aria-hidden />Live · updated {updatedAt ? updatedAt.toLocaleTimeString() : '…'} · <Link className="underline hover:text-white" to="/dashboard/earnings">See every sale</Link></p>
      </section>

      {active && active.length > 0 && (
        <section aria-labelledby="links-title" className="grid gap-4 md:grid-cols-2">
          <h2 id="links-title" className="h2 md:col-span-2">Your products</h2>
          {active.map((s) => (
            <div key={s.id} className="card flex min-w-0 flex-col gap-3 p-4">
              <div className="flex items-start justify-between gap-3">
                <Link to="/dashboard/my-products" className="font-semibold text-white hover:text-glow">{s.products?.name ?? 'Product'}</Link>
                <StatusBadge status="active" />
              </div>
              <p className="truncate rounded-lg border border-line bg-night/50 px-3 py-2 font-mono text-xs text-sky" title={s.referral_url ?? ''}>{s.referral_url}</p>
              {s.referral_url && <CopyButton text={s.referral_url} label="Copy link" copiedLabel="Link copied" className="btn-primary btn-sm" toastText="Your tracking link is on the clipboard" />}
            </div>
          ))}
        </section>
      )}

      {stats && <PerformanceChart daily={stats.daily} title="Performance over time" />}

      <section aria-labelledby="activity-title">
        <h2 id="activity-title" className="h2 mb-4">Recent sales activity</h2>
        {!activity ? (
          <div className="space-y-2">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-12 w-full" />)}</div>
        ) : activity.length === 0 ? (
          <EmptyState icon="clock" title="No activity yet" action={<Link className="btn-primary" to="/dashboard/my-products#choose">Choose a product</Link>}>
            Share your tracking link. Sales appear here as soon as Stripe confirms the payment.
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
