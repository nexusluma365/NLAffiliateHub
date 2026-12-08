import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../../components/icons';
import { Alert, PageHeader, Skeleton, Stat } from '../../components/ui';
import { formatDate, formatMoney } from '../../lib/format';
import { supabase } from '../../lib/supabase';

export interface Metrics {
  published_products: number; registered_affiliates: number; active_affiliates: number; total_orders: number;
  gross_sales_cents: number; refunds_cents: number; affiliate_sales_cents: number; commission_liabilities_cents: number;
  paid_commissions_cents: number; commission_last_synced_at: string | null;
  top_products: { id: string; name: string; orders: number; sales_cents: number }[];
  top_affiliates: { id: string; full_name: string; conversions: number; sales_cents: number }[];
  sales_by_category: { category: string; orders: number; sales_cents: number }[];
}

export function useMetrics() {
  const [m, setM] = useState<Metrics | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    supabase.rpc('admin_metrics').then(({ data, error: err }) => (err ? setError(err.message) : setM(data as Metrics)));
  }, []);
  return { m, error };
}

export function MetricGrid({ m }: { m: Metrics }) {
  const sync = `Rewardful cache · synced ${formatDate(m.commission_last_synced_at)}`;
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <Stat icon="box" label="Published products" value={m.published_products} hint="Excludes sample listings" />
      <Stat icon="users" label="Registered affiliates" value={m.registered_affiliates} />
      <Stat icon="check" label="Active affiliates" value={m.active_affiliates} />
      <Stat icon="cart" label="Total orders" value={m.total_orders} />
      <Stat icon="chart" label="Gross sales" value={formatMoney(m.gross_sales_cents)} />
      <Stat icon="refresh" label="Refunds" value={formatMoney(m.refunds_cents)} />
      <Stat icon="link" label="Affiliate-attributed sales" value={formatMoney(m.affiliate_sales_cents)} hint="Confirmed by Rewardful" />
      <Stat icon="wallet" label="Commission liabilities" value={formatMoney(m.commission_liabilities_cents)} hint={sync} />
      <Stat icon="wallet" label="Paid commissions" value={formatMoney(m.paid_commissions_cents)} hint={sync} />
    </div>
  );
}

interface LogRow { id: string; action: string; resource_type: string; resource_id: string | null; created_at: string }

export default function AdminOverview() {
  const { m, error } = useMetrics();
  const [totalProducts, setTotalProducts] = useState<number | null>(null);
  const [logs, setLogs] = useState<LogRow[] | null>(null);
  useEffect(() => {
    supabase.from('products').select('id', { count: 'exact', head: true }).eq('is_sample', false).then(({ count }) => setTotalProducts(count ?? 0));
    supabase.from('audit_logs').select('id, action, resource_type, resource_id, created_at').order('created_at', { ascending: false }).limit(8).then(({ data }) => setLogs((data as LogRow[]) ?? []));
  }, []);
  const sk = <Skeleton className="h-7 w-16" />;
  return (
    <div className="space-y-8">
      <PageHeader eyebrow="Administration" title="Overview" description="Live figures from recorded orders and synchronized Rewardful data.">
        <Link className="btn-primary btn-sm" to="/admin/products/new"><Icon name="plus" className="h-4 w-4" />Add product</Link>
      </PageHeader>
      {error && <Alert kind="error">{error}</Alert>}
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-label="Key metrics">
        <Stat icon="box" label="Total products" value={totalProducts ?? sk} hint="All statuses, excluding samples" />
        <Stat icon="check" label="Published products" value={m ? m.published_products : sk} />
        <Stat icon="users" label="Active affiliates" value={m ? m.active_affiliates : sk} hint={m ? `${m.registered_affiliates} registered` : undefined} />
        <Stat icon="cart" label="Total orders" value={m ? m.total_orders : sk} />
        <Stat icon="chart" label="Gross sales" value={m ? formatMoney(m.gross_sales_cents) : sk} hint={m ? `${formatMoney(m.refunds_cents)} refunded` : undefined} />
        <Stat icon="wallet" label="Commission liabilities" value={m ? formatMoney(m.commission_liabilities_cents) : sk} hint={m ? `Rewardful cache · synced ${formatDate(m.commission_last_synced_at)}` : undefined} />
      </section>
      <section aria-labelledby="recent-title">
        <div className="mb-4 flex items-center justify-between"><h2 id="recent-title" className="h2">Recent activity</h2><Link to="/admin/audit-logs" className="btn-ghost btn-sm">All audit logs <Icon name="arrowRight" className="h-4 w-4" /></Link></div>
        {!logs ? <Skeleton className="h-40 w-full rounded-2xl" /> : logs.length === 0 ? <p className="muted">No administrative activity yet.</p> : (
          <ul className="divide-y divide-line rounded-2xl border border-line bg-white/[0.02]">
            {logs.map((l) => (
              <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
                <span><span className="font-medium text-white">{l.action.replace(/[._]/g, ' ')}</span> <span className="text-mist">· {l.resource_type}</span></span>
                <span className="text-xs text-mist">{formatDate(l.created_at)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
