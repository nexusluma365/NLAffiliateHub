import { useEffect, useState } from 'react';
import { CommissionsChart } from '../../components/CommissionsChart';
import { Link } from 'react-router-dom';
import { Icon } from '../../components/icons';
import { Alert, EmptyState, PageHeader, Skeleton, Stat, StatusBadge } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { formatDate, formatMoney } from '../../lib/format';
import { supabase } from '../../lib/supabase';
import { commissionDate, openRewardfulPortal, sumBy, useActivity, useCommissions, useRewardfulRefresh, useSales } from './hooks';

export default function Overview() {
  const { profile, affiliate } = useAuth();
  const { rows, syncedAt, reload } = useCommissions();
  const r = useRewardfulRefresh(reload);
  const activity = useActivity();
  const sales = useSales();
  const [products, setProducts] = useState<number | null>(null);

  useEffect(() => {
    supabase.from('affiliate_products').select('id', { count: 'exact', head: true }).eq('enrollment_status', 'active')
      .then(({ count }) => setProducts(count ?? 0));
  }, []);
  const liveSales = sales?.filter((s) => s.attribution_status === 'confirmed' || s.attribution_status === 'submitted') ?? null;
  const verifying = sales?.filter((s) => s.attribution_status === 'submitted').length ?? 0;
  const saleCents = liveSales?.reduce((a, s) => a + (s.sale_amount_cents ?? 0), 0) ?? 0;

  const money = (v: number) => (rows ? formatMoney(v) : <Skeleton className="h-7 w-24" />);
  const lastSync = r.refreshedAt ?? syncedAt;

  return (
    <div className="space-y-8">
      <PageHeader eyebrow="Affiliate dashboard" title={`Welcome back${profile?.full_name ? `, ${profile.full_name.split(' ')[0]}` : ''}.`}
        description="Your selected offers, attributed sales and commission status in one place.">
        <button className="btn-secondary btn-sm" disabled={r.busy || !affiliate?.rewardful_affiliate_id} onClick={() => void r.refresh()}>
          <Icon name="refresh" className={`h-4 w-4 ${r.busy ? 'animate-spin' : ''}`} />{r.busy ? 'Syncing…' : 'Sync now'}
        </button>
      </PageHeader>
      {r.error && <Alert kind="error">{r.error}</Alert>}
      {affiliate?.payout_setup_status === 'not_started' && (
        <Alert kind="warning">Add your payout details in the affiliate portal so approved commissions can be paid. <button className="font-semibold underline" onClick={() => void openRewardfulPortal().catch(() => {})}>Open portal</button></Alert>
      )}

      <section aria-label="Key metrics" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <Stat icon="chart" label="Total attributed sales" value={liveSales ? liveSales.length : <Skeleton className="h-7 w-10" />}
          hint={liveSales ? `${formatMoney(saleCents)} in sales${verifying ? ` · ${verifying} awaiting verification` : ''}` : undefined} />
        <Stat icon="clock" label="Pending commissions" value={money(sumBy(rows ?? [], 'pending'))} hint="Earned — inside refund window" />
        <Stat icon="check" label="Approved commissions" value={money(sumBy(rows ?? [], ['approved', 'scheduled']))} hint="Due or scheduled for payout" />
        <Stat icon="wallet" label="Paid commissions" value={money(sumBy(rows ?? [], 'paid'))} hint="Confirmed by payout provider" />
        <Stat icon="sparkle" label="Total commissions earned" value={money(sumBy(rows ?? [], ['pending', 'approved', 'scheduled', 'paid']))} hint="All non-reversed commissions" />
        <Stat icon="link" label="My active products" value={products ?? <Skeleton className="h-7 w-10" />} hint="With a live tracked link" />
      </section>
      <p className="-mt-4 flex items-center gap-2 text-xs text-mist"><span className={`h-2 w-2 rounded-full ${lastSync ? 'bg-emerald-400' : 'bg-amber-400'}`} aria-hidden />Commission data source: Rewardful · last synchronized {formatDate(lastSync)}</p>

      {rows && rows.length > 0 && (
        <CommissionsChart points={rows.filter((c) => c.status !== 'reversed').map((c) => ({ date: commissionDate(c), cents: c.amount_cents }))} />
      )}

      <section aria-label="Quick actions" className="grid gap-3 sm:grid-cols-3">
        {[
          { to: '/dashboard/marketplace', icon: 'grid' as const, title: 'Browse Marketplace', text: 'Find new offers to promote' },
          { to: '/dashboard/my-products', icon: 'link' as const, title: 'My Promo Links', text: 'Copy your tracked links' },
          { to: '/dashboard/commissions', icon: 'wallet' as const, title: 'View Commissions', text: 'Status and payout history' },
        ].map((a) => (
          <Link key={a.to} to={a.to} className="card card-hover group flex items-center gap-4 p-4">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-glow/25 bg-accent/15"><Icon name={a.icon} className="h-5 w-5 text-white" /></span>
            <span className="min-w-0 flex-1"><span className="block font-semibold text-white">{a.title}</span><span className="block text-sm text-mist">{a.text}</span></span>
            <Icon name="arrowRight" className="h-4 w-4 text-mist transition group-hover:translate-x-1 group-hover:text-white" />
          </Link>
        ))}
      </section>

      <section aria-labelledby="activity-title">
        <h2 id="activity-title" className="h2 mb-4">Recent activity</h2>
        {!activity ? (
          <div className="space-y-2">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-12 w-full" />)}</div>
        ) : activity.length === 0 ? (
          <EmptyState icon="clock" title="No activity yet" action={<Link className="btn-primary" to="/dashboard/marketplace">Choose your first product</Link>}>
            You haven't earned a commission yet. Choose a product and start sharing your promotional link — sales appear here automatically.
          </EmptyState>
        ) : (
          <>
            <div className="table-wrap hidden md:block">
              <table className="table">
                <thead><tr><th scope="col">Product</th><th scope="col">Activity</th><th scope="col">Date</th><th scope="col">Commission</th><th scope="col">Status</th></tr></thead>
                <tbody className="divide-y divide-line">
                  {activity.map((a) => (
                    <tr key={a.id}>
                      <td>{a.productId ? <Link className="hover:text-glow" to={`/dashboard/product/${a.productId}`}>{a.product}</Link> : a.product}</td>
                      <td className="text-mist">{a.type}</td>
                      <td className="whitespace-nowrap text-mist">{formatDate(a.date)}</td>
                      <td>{a.amountCents != null ? formatMoney(a.amountCents, a.currency) : '—'}</td>
                      <td><StatusBadge status={a.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className="space-y-2 md:hidden">
              {activity.map((a) => (
                <li key={a.id} className="card flex items-start justify-between gap-3 p-4">
                  <div className="min-w-0"><p className="truncate font-medium text-white">{a.product}</p><p className="text-xs text-mist">{a.type} · {formatDate(a.date)}</p></div>
                  <div className="flex shrink-0 flex-col items-end gap-1">{a.amountCents != null && <span className="text-sm font-semibold">{formatMoney(a.amountCents, a.currency)}</span>}<StatusBadge status={a.status} /></div>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    </div>
  );
}
