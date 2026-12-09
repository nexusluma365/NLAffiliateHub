import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../../components/icons';
import { Alert, PageHeader, Skeleton, Stat } from '../../components/ui';
import { api } from '../../lib/api';
import { formatDate, formatMoney } from '../../lib/format';
import { supabase } from '../../lib/supabase';

/** Result of the admin_metrics() database function (all amounts in cents). */
export interface Metrics {
  published_products: number; registered_affiliates: number; active_affiliates: number;
  total_orders: number; affiliate_orders: number; affiliate_sales_cents: number;
  gross_sales_cents: number; discounts_cents: number; taxes_cents: number; stripe_fees_cents: number; orders_missing_fee_data: number;
  refunds_cents: number; chargebacks_cents: number; dispute_fees_cents: number;
  commissions_earned_cents: number; commissions_reversed_cents: number;
  commission_pending_cents: number; commission_approved_cents: number; commission_scheduled_cents: number;
  payouts_completed_cents: number; commission_liabilities_cents: number; net_revenue_cents: number;
  top_products: { id: string; name: string; orders: number; sales_cents: number }[];
  top_affiliates: { id: string; public_id: string; full_name: string; conversions: number; sales_cents: number; commission_cents: number }[];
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

interface StripeBalance { available: { amount: number; currency: string }[]; pending: { amount: number; currency: string }[]; mode: string }

/** Revenue waterfall: gross → deductions → net. Gross revenue is not profit. */
export function FinanceBreakdown({ m }: { m: Metrics }) {
  const lines: [string, number, string?][] = [
    ['Gross sales (charged to customers)', m.gross_sales_cents],
    ['Sales tax collected (owed to tax authorities)', -m.taxes_cents],
    ['Stripe processing fees', -m.stripe_fees_cents, m.orders_missing_fee_data ? `${m.orders_missing_fee_data} order(s) awaiting fee data` : undefined],
    ['Refunds', -m.refunds_cents],
    ['Chargebacks (lost disputes)', -m.chargebacks_cents],
    ['Dispute fees', -m.dispute_fees_cents],
    ['Affiliate commissions (excluding reversed)', -m.commissions_earned_cents],
  ];
  return (
    <section className="card p-5" aria-labelledby="fin-title">
      <h2 id="fin-title" className="h2">Revenue breakdown</h2>
      <p className="muted mt-1">All-time, from Stripe-confirmed orders. Discounts given: {formatMoney(m.discounts_cents)} (already excluded from gross).</p>
      <dl className="mt-4 divide-y divide-line text-sm">
        {lines.map(([label, cents, note]) => (
          <div key={label} className="flex items-baseline justify-between gap-4 py-2">
            <dt className="text-mist">{label}{note && <span className="block text-xs text-amber-200">{note}</span>}</dt>
            <dd className={`font-mono ${cents < 0 ? 'text-red-200' : 'text-white'}`}>{cents < 0 ? '−' : ''}{formatMoney(Math.abs(cents))}</dd>
          </div>
        ))}
        <div className="flex items-baseline justify-between gap-4 pt-3">
          <dt className="font-semibold text-white">Net business revenue</dt>
          <dd className="font-mono text-lg font-bold text-white">{formatMoney(m.net_revenue_cents)}</dd>
        </div>
      </dl>
    </section>
  );
}

export default function AdminOverview() {
  const { m, error } = useMetrics();
  const [balance, setBalance] = useState<StripeBalance | null | undefined>(undefined);
  const [logs, setLogs] = useState<{ id: string; action: string; resource_type: string; created_at: string }[] | null>(null);
  useEffect(() => {
    api<{ stripe: StripeBalance | null }>('/api/admin/finance').then((r) => setBalance(r.stripe)).catch(() => setBalance(null));
    supabase.from('audit_logs').select('id, action, resource_type, created_at').order('created_at', { ascending: false }).limit(8).then(({ data }) => setLogs(data ?? []));
  }, []);
  const sk = <Skeleton className="h-7 w-16" />;
  const usd = (list?: { amount: number; currency: string }[]) => (list ?? []).filter((b) => b.currency === 'usd').reduce((a, b) => a + b.amount, 0);

  return (
    <div className="space-y-8">
      <PageHeader eyebrow="Administration" title="Overview" description="Live figures from Stripe-confirmed orders and the commission ledger.">
        <Link className="btn-primary btn-sm" to="/admin/products/new"><Icon name="plus" className="h-4 w-4" />Add product</Link>
      </PageHeader>
      {error && <Alert kind="error">{error}</Alert>}

      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4" aria-label="Key metrics">
        <Stat icon="chart" label="Gross sales" value={m ? formatMoney(m.gross_sales_cents) : sk} hint={m ? `${m.total_orders} orders · ${m.affiliate_orders} referred` : undefined} />
        <Stat icon="sparkle" label="Net business revenue" value={m ? formatMoney(m.net_revenue_cents) : sk} hint="After tax, fees, refunds, chargebacks and commissions" />
        <Stat icon="wallet" label="Commission liabilities" value={m ? formatMoney(m.commission_liabilities_cents) : sk} hint={m ? `${formatMoney(m.commission_pending_cents)} pending · ${formatMoney(m.commission_approved_cents)} approved` : undefined} />
        <Stat icon="check" label="Payouts completed" value={m ? formatMoney(m.payouts_completed_cents) : sk} hint={m ? `${formatMoney(m.commission_scheduled_cents)} processing` : undefined} />
        <Stat icon="users" label="Active affiliates" value={m ? m.active_affiliates : sk} hint={m ? `${m.registered_affiliates} registered` : undefined} />
        <Stat icon="box" label="Published products" value={m ? m.published_products : sk} />
        <Stat icon="wallet" label="Stripe balance — available" value={balance === undefined ? sk : balance ? formatMoney(usd(balance.available)) : '—'} hint={balance ? `${balance.mode} mode` : balance === null ? 'Stripe unavailable' : undefined} />
        <Stat icon="clock" label="Stripe balance — pending" value={balance === undefined ? sk : balance ? formatMoney(usd(balance.pending)) : '—'} hint="Not yet available to pay out" />
      </section>

      {m && <FinanceBreakdown m={m} />}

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
