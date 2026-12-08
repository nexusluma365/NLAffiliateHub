import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { COMMISSION_STATUS_LABELS, type CommissionUiStatus } from '../../../shared/commissionStatus';
import { Icon } from '../../components/icons';
import { Alert, CommissionBadge, EmptyState, PageHeader, Skeleton, Stat } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { formatDate, formatMoney } from '../../lib/format';
import { formatCommission } from '../../../shared/money';
import { useSiteContent } from '../../lib/siteContent';
import type { CommissionRow } from '../../lib/types';
import { commissionDate, openRewardfulPortal, SALE_LABEL, sumBy, useCommissions, useRewardfulRefresh, useSales } from './hooks';

type Row = CommissionRow;
const STATUSES = Object.keys(COMMISSION_STATUS_LABELS) as CommissionUiStatus[];
const LABEL: Record<CommissionUiStatus, string> = { pending: 'Pending', approved: 'Approved', scheduled: 'Scheduled payouts', paid: 'Paid', reversed: 'Reversed' };
const ICON = { pending: 'clock', approved: 'check', scheduled: 'refresh', paid: 'wallet', reversed: 'x' } as const;

const PAYOUT: Record<CommissionUiStatus, string> = { pending: 'Not yet due', approved: 'Awaiting next payout', scheduled: 'Payout processing', paid: 'Paid', reversed: 'Not payable' };

export default function Commissions() {
  const { affiliate } = useAuth();
  const { program } = useSiteContent();
  const { rows, syncedAt, reload } = useCommissions();
  const r = useRewardfulRefresh(reload);
  const [filter, setFilter] = useState<CommissionUiStatus | ''>('');
  const [product, setProduct] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const sales = useSales();
  const saleByOrder = useMemo(() => new Map((sales ?? []).map((s) => [s.order_id, s])), [sales]);
  const products = useMemo(() => [...new Map((rows ?? []).filter((c) => c.product_id).map((c) => [c.product_id!, c.products?.name ?? 'Product'])).entries()], [rows]);
  const list = (rows as Row[] | null)?.filter((c) => {
    const d = commissionDate(c).slice(0, 10);
    return (!filter || c.status === filter) && (!product || c.product_id === product) && (!from || d >= from) && (!to || d <= to);
  }) ?? null;
  const pendingVerification = (sales ?? []).filter((s) => s.attribution_status === 'submitted' && (!product || s.product_id === product));

  return (
    <div className="space-y-8">
      <PageHeader eyebrow="Earnings" title="Commissions" description="Commission status is reported by Rewardful. Nothing is shown as paid until the payout provider confirms it.">
        <button className="btn-secondary btn-sm" disabled={r.busy || !affiliate?.rewardful_affiliate_id} onClick={() => void r.refresh()}><Icon name="refresh" className={`h-4 w-4 ${r.busy ? 'animate-spin' : ''}`} />{r.busy ? 'Syncing…' : 'Sync now'}</button>
      </PageHeader>
      {r.error && <Alert kind="error">{r.error}</Alert>}

      <section aria-label="Commission totals" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {STATUSES.map((s) => (
          <button key={s} type="button" onClick={() => setFilter(filter === s ? '' : s)} aria-pressed={filter === s} className={`text-left transition ${filter === s ? 'ring-2 ring-glow/60 rounded-2xl' : ''}`}>
            <Stat icon={ICON[s]} label={LABEL[s]} value={rows ? formatMoney(sumBy(rows, s)) : <Skeleton className="h-7 w-20" />} hint={COMMISSION_STATUS_LABELS[s].split('— ')[1]} />
          </button>
        ))}
      </section>

      <section aria-labelledby="hist-title">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 id="hist-title" className="h2">Commission history</h2>
          <div className="flex flex-wrap items-end gap-2">
            <div><label className="block text-xs text-mist" htmlFor="cp">Product</label>
              <select id="cp" className="input w-48" value={product} onChange={(e) => setProduct(e.target.value)}>
                <option value="">All products</option>
                {products.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </select></div>
            <div><label className="block text-xs text-mist" htmlFor="cfrom">From</label><input id="cfrom" type="date" className="input w-40" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
            <div><label className="block text-xs text-mist" htmlFor="cto">To</label><input id="cto" type="date" className="input w-40" value={to} onChange={(e) => setTo(e.target.value)} /></div>
            <div><label className="block text-xs text-mist" htmlFor="cf">Status</label>
              <select id="cf" className="input w-44" value={filter} onChange={(e) => setFilter(e.target.value as CommissionUiStatus | '')}>
                <option value="">All</option>
                {STATUSES.map((s) => <option key={s} value={s}>{LABEL[s]}</option>)}
              </select></div>
            {(product || from || to || filter) && <button className="btn-ghost btn-sm" onClick={() => { setProduct(''); setFrom(''); setTo(''); setFilter(''); }}>Clear</button>}
          </div>
        </div>
        {pendingVerification.length > 0 && !filter && (
          <ul className="mb-4 space-y-2" aria-label="Sales awaiting verification">
            {pendingVerification.map((s) => (
              <li key={s.id} className="card flex flex-wrap items-center justify-between gap-3 border-glow/30 p-4">
                <span><span className="block font-medium text-white">{SALE_LABEL.submitted}</span>
                  <span className="text-sm text-mist">{s.products?.name ?? 'Product'} · {formatDate(s.created_at)}{s.sale_amount_cents != null ? ` · sale ${formatMoney(s.sale_amount_cents, s.currency ?? 'usd')}` : ''}</span></span>
                <span className="text-xs text-mist">The commission appears here once Rewardful confirms it.</span>
              </li>
            ))}
          </ul>
        )}
        {!list ? (
          <div className="space-y-2">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-12 w-full" />)}</div>
        ) : list.length === 0 ? (
          <EmptyState icon="wallet" title={filter ? `No ${LABEL[filter].toLowerCase()} commissions` : 'No commissions yet'} action={!filter ? <Link className="btn-primary" to="/dashboard/my-products">Get my promo links</Link> : undefined}>
            Commissions appear here after a referred customer completes a qualifying purchase and Rewardful records it.
          </EmptyState>
        ) : (
          <>
            <div className="table-wrap hidden md:block">
              <table className="table">
                <thead><tr><th scope="col">Sale date</th><th scope="col">Product</th><th scope="col">Sale amount</th><th scope="col">Rate</th><th scope="col">Commission</th><th scope="col">Status</th><th scope="col">Refund</th><th scope="col">Payout</th></tr></thead>
                <tbody className="divide-y divide-line">
                  {list.map((c) => {
                    const sale = c.order_id ? saleByOrder.get(c.order_id) : undefined;
                    return (
                      <tr key={c.id}>
                        <td className="whitespace-nowrap text-mist">{formatDate(commissionDate(c))}</td>
                        <td>{c.products?.name ?? (c.product_id ? 'Product' : <span className="text-mist">Not yet matched</span>)}</td>
                        <td>{sale?.sale_amount_cents != null ? formatMoney(sale.sale_amount_cents, sale.currency ?? c.currency) : '—'}</td>
                        <td className="text-mist">{c.products?.commission_type ? formatCommission(c.products.commission_type, c.products.commission_value ?? 0, c.currency) : '—'}</td>
                        <td className="font-semibold">{formatMoney(c.amount_cents, c.currency)}</td>
                        <td><CommissionBadge status={c.status} /></td>
                        <td className="text-mist">{c.status === 'reversed' || sale?.attribution_status === 'reversed' ? 'Refunded / reversed' : '—'}</td>
                        <td className="text-xs text-mist">{PAYOUT[c.status]}{c.provider_payout_id ? <span className="block font-mono">{c.provider_payout_id}</span> : null}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <ul className="space-y-2 md:hidden">
              {list.map((c) => (
                <li key={c.id} className="card p-4">
                  <div className="flex items-start justify-between gap-3"><span className="font-medium">{c.products?.name ?? 'Product'}</span><span className="font-semibold">{formatMoney(c.amount_cents, c.currency)}</span></div>
                  <div className="mt-2 flex items-center justify-between gap-2 text-xs text-mist"><span>{formatDate(commissionDate(c))} · {PAYOUT[c.status]}</span><CommissionBadge status={c.status} /></div>
                </li>
              ))}
            </ul>
          </>
        )}
        <p className="mt-3 text-xs text-mist">Cached copy of Rewardful (system of record) · last synchronized {formatDate(r.refreshedAt ?? syncedAt)}</p>
      </section>

      <section aria-labelledby="payout-title" className="card grid gap-6 p-6 md:grid-cols-[1fr_auto] md:items-center">
        <div>
          <h2 id="payout-title" className="h2 flex items-center gap-2"><Icon name="shield" className="h-5 w-5 text-white" />Payout setup</h2>
          <p className="mt-2 text-sm text-mist">{program.payout_note}</p>
          <p className="mt-2 text-sm">
            Status: {affiliate?.payout_setup_status === 'complete' ? <span className="text-emerald-300">Payout method on file</span> : affiliate?.payout_setup_status === 'not_started' ? <span className="text-amber-300">No payout method yet</span> : <span className="text-mist">Unknown — check the portal</span>}
          </p>
          <p className="mt-2 text-xs text-mist">Nexus Luma never asks for your bank details on this site. Payout details are entered securely in the Rewardful affiliate portal.</p>
        </div>
        <button className="btn-primary" disabled={!affiliate?.rewardful_affiliate_id} onClick={() => void openRewardfulPortal().catch((e) => alert(e.message))}>Manage payout method <Icon name="external" className="h-4 w-4" /></button>
      </section>
    </div>
  );
}
