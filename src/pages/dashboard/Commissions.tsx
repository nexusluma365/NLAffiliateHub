import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { COMMISSION_STATUS_LABELS, type CommissionUiStatus } from '../../../shared/commissionStatus';
import { EmptyState, CommissionBadge, PageHeader, Skeleton, Stat } from '../../components/ui';
import { formatCommission, formatDate, formatMoney } from '../../lib/format';
import { useSiteContent } from '../../lib/siteContent';
import { sumBy, useCommissions, useProgramSettings } from './hooks';

const STATUSES = Object.keys(COMMISSION_STATUS_LABELS) as CommissionUiStatus[];
const LABEL: Record<CommissionUiStatus, string> = { pending: 'Pending', approved: 'Approved / payable', scheduled: 'Transfer initiated', paid: 'Transferred', reversed: 'Reversed' };
const ICON = { pending: 'clock', approved: 'check', scheduled: 'refresh', paid: 'wallet', reversed: 'x' } as const;

function whenPayable(status: CommissionUiStatus, holdUntil: string | null, holdReason: string | null) {
  if (status === 'pending') return holdReason ? `On hold: ${holdReason}` : holdUntil ? `Approves ${formatDate(holdUntil)}` : 'Awaiting review';
  if (status === 'approved') return 'Payable in the next payout run';
  if (status === 'scheduled') return 'Transfer initiated';
  if (status === 'paid') return 'Transferred (see Payouts for bank deposit)';
  return 'Not payable';
}

export default function Commissions() {
  const { program } = useSiteContent();
  const settings = useProgramSettings();
  const { rows } = useCommissions();
  const [filter, setFilter] = useState<CommissionUiStatus | ''>('');
  const [product, setProduct] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const products = useMemo(() => [...new Map((rows ?? []).map((c) => [c.product_id, c.products?.name ?? 'Product'])).entries()], [rows]);
  const list = rows?.filter((c) => {
    const d = c.created_at.slice(0, 10);
    return (!filter || c.status === filter) && (!product || c.product_id === product) && (!from || d >= from) && (!to || d <= to);
  }) ?? null;
  const reversedCents = (rows ?? []).reduce((a, c) => a + c.original_amount_cents - c.amount_cents, 0);

  return (
    <div className="space-y-8">
      <PageHeader eyebrow="Earnings" title="Commissions"
        description={`A commission is recorded only after Stripe confirms the customer's payment. It stays pending for ${settings?.commission_hold_days ?? 30} days (the refund window), then becomes available for payout.`}>
        <Link className="btn-secondary btn-sm" to="/dashboard/payouts">Payouts</Link>
      </PageHeader>

      <section aria-label="Commission totals" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {STATUSES.map((s) => (
          <button key={s} type="button" onClick={() => setFilter(filter === s ? '' : s)} aria-pressed={filter === s} className={`text-left transition ${filter === s ? 'rounded-2xl ring-2 ring-glow/60' : ''}`}>
            <Stat icon={ICON[s]} label={LABEL[s]} value={rows ? formatMoney(s === 'reversed' ? reversedCents : sumBy(rows, s)) : <Skeleton className="h-7 w-20" />} hint={COMMISSION_STATUS_LABELS[s].split('— ')[1]} />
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
              </select>
            </div>
            <div><label className="block text-xs text-mist" htmlFor="cf">From</label><input id="cf" type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
            <div><label className="block text-xs text-mist" htmlFor="ct">To</label><input id="ct" type="date" className="input" value={to} onChange={(e) => setTo(e.target.value)} /></div>
          </div>
        </div>
        {!list ? (
          <Skeleton className="h-40 w-full" />
        ) : list.length === 0 ? (
          <EmptyState icon="wallet" title={rows?.length ? 'No commissions match these filters' : 'No commissions yet'} action={rows?.length ? <button className="btn-secondary" onClick={() => { setFilter(''); setProduct(''); setFrom(''); setTo(''); }}>Clear filters</button> : <Link className="btn-primary" to="/dashboard/my-products">Copy my links</Link>}>
            Commissions appear here as soon as a customer who used your link completes a purchase and Stripe confirms the payment.
          </EmptyState>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th scope="col">Date</th><th scope="col">Product</th><th scope="col">Sale</th><th scope="col">Rate</th><th scope="col">Commission</th><th scope="col">Status</th><th scope="col">Payout</th></tr></thead>
              <tbody className="divide-y divide-line">
                {list.map((c) => (
                  <tr key={c.id}>
                    <td className="whitespace-nowrap text-mist">{formatDate(c.created_at)}</td>
                    <td>{c.products?.name ?? 'Product'}</td>
                    <td>{formatMoney(c.basis_cents, c.currency)}</td>
                    <td className="text-mist">{formatCommission(c.commission_type, c.commission_value, c.currency)}</td>
                    <td className="font-semibold">{formatMoney(c.amount_cents, c.currency)}{c.amount_cents !== c.original_amount_cents && <span className="ml-1 text-xs font-normal text-mist line-through">{formatMoney(c.original_amount_cents, c.currency)}</span>}</td>
                    <td><CommissionBadge status={c.status} /></td>
                    <td className="text-xs text-mist">{c.status === 'reversed' ? c.reversal_reason ?? 'Reversed' : whenPayable(c.status, c.hold_until, c.hold_reason)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-3 text-xs text-mist">{program.commission_note} Commission rates are locked in at the time of each sale. Refunds reduce or reverse the related commission; if it was already paid, the amount is deducted from your next payout.</p>
      </section>
    </div>
  );
}
