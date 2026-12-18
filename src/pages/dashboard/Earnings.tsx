import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AFFILIATE_STATUS_LABELS, PAYOUT_STATUS_LABELS, affiliateCommissionStatus, affiliatePayoutStatus, orderReference,
  type AffiliateCommissionStatus,
} from '../../../shared/commissionStatus';
import { EmptyState, PageHeader, Skeleton, Stat, StatusBadge } from '../../components/ui';
import { formatDate, formatMoney } from '../../lib/format';
import { useSiteContent } from '../../lib/siteContent';
import { PayoutHistorySection } from './PayoutSections';
import { useCommissions, useProgramSettings, useStats } from './hooks';

const STATUSES = Object.keys(AFFILIATE_STATUS_LABELS) as AffiliateCommissionStatus[];

/** Sales & Earnings: every attributed sale, its commission and where that commission is in the payout cycle. */
export default function Earnings() {
  const { program } = useSiteContent();
  const settings = useProgramSettings();
  const { rows } = useCommissions();
  const { stats } = useStats(365);
  const t = stats?.totals;
  const [status, setStatus] = useState<AffiliateCommissionStatus | ''>('');
  const [product, setProduct] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const products = useMemo(() => [...new Map((rows ?? []).map((c) => [c.product_id, c.products?.name ?? 'Product'])).entries()], [rows]);
  const list = rows?.filter((c) => {
    const d = c.created_at.slice(0, 10);
    return (!status || affiliateCommissionStatus(c) === status) && (!product || c.product_id === product) && (!from || d >= from) && (!to || d <= to);
  }) ?? null;
  const filtered = Boolean(status || product || from || to);
  const clear = () => { setStatus(''); setProduct(''); setFrom(''); setTo(''); };
  const sk = <Skeleton className="h-7 w-20" />;

  return (
    <div className="space-y-8">
      <PageHeader eyebrow="Sales & Earnings" title="Sales & Earnings"
        description={`A sale is recorded only after Stripe confirms the payment. Its commission stays Pending for ${settings?.commission_hold_days ?? 30} days (the refund window), then becomes Approved and is included in the next payout.`} />

      <section aria-label="Earnings summary" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat icon="cart" label="Attributed sales" value={t ? t.orders.toLocaleString() : sk} hint={t ? `${formatMoney(t.gross_sales_cents)} in referred sales` : undefined} />
        <Stat icon="clock" label="Pending" value={t ? formatMoney(t.pending_cents) : sk} hint="Inside the refund window" />
        <Stat icon="check" label="Approved, awaiting payout" value={t ? formatMoney(t.approved_cents + t.scheduled_cents) : sk} hint={t && t.scheduled_cents ? `${formatMoney(t.scheduled_cents)} is being paid now` : 'Paid in the next payout run'} />
        <Stat icon="wallet" label="Paid" value={t ? formatMoney(t.paid_cents) : sk} hint="Sent to your payout account" />
      </section>

      <section aria-labelledby="sales-title">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <h2 id="sales-title" className="h2">Sales</h2>
          <div className="flex flex-wrap items-end gap-2">
            <div><label className="block text-xs text-mist" htmlFor="es">Status</label>
              <select id="es" className="input w-36" value={status} onChange={(e) => setStatus(e.target.value as AffiliateCommissionStatus | '')}>
                <option value="">All statuses</option>
                {STATUSES.map((s) => <option key={s} value={s}>{AFFILIATE_STATUS_LABELS[s]}</option>)}
              </select>
            </div>
            <div><label className="block text-xs text-mist" htmlFor="ep">Product</label>
              <select id="ep" className="input w-48" value={product} onChange={(e) => setProduct(e.target.value)}>
                <option value="">All products</option>
                {products.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </select>
            </div>
            <div><label className="block text-xs text-mist" htmlFor="ef">From</label><input id="ef" type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
            <div><label className="block text-xs text-mist" htmlFor="et">To</label><input id="et" type="date" className="input" value={to} onChange={(e) => setTo(e.target.value)} /></div>
            {filtered && <button type="button" className="btn-ghost btn-sm" onClick={clear}>Clear</button>}
          </div>
        </div>

        {!list ? (
          <Skeleton className="h-40 w-full" />
        ) : list.length === 0 ? (
          <EmptyState icon="wallet" title={rows?.length ? 'No sales match these filters' : 'No sales yet'}
            action={rows?.length ? <button className="btn-secondary" onClick={clear}>Clear filters</button> : <Link className="btn-primary" to="/dashboard/my-products">Copy my links</Link>}>
            Sales appear here as soon as a customer who used your link pays and Stripe confirms the payment.
          </EmptyState>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th scope="col">Date</th><th scope="col">Product</th><th scope="col">Order</th><th scope="col">Sale</th><th scope="col">Commission</th><th scope="col">Status</th><th scope="col">Payout</th></tr></thead>
              <tbody className="divide-y divide-line">
                {list.map((c) => {
                  const st = affiliateCommissionStatus(c);
                  const ps = affiliatePayoutStatus(c);
                  return (
                    <tr key={c.id}>
                      <td className="whitespace-nowrap text-mist">{formatDate(c.created_at)}</td>
                      <td>{c.products?.name ?? 'Product'}</td>
                      <td className="font-mono text-xs">{orderReference(c.order_id)}</td>
                      <td>{formatMoney(c.basis_cents, c.currency)}</td>
                      <td className="font-semibold">
                        {formatMoney(c.amount_cents, c.currency)}
                        {c.amount_cents !== c.original_amount_cents && <span className="ml-1 text-xs font-normal text-mist line-through">{formatMoney(c.original_amount_cents, c.currency)}</span>}
                      </td>
                      <td><StatusBadge status={st} /></td>
                      <td className="text-xs text-mist">
                        {PAYOUT_STATUS_LABELS[ps]}
                        {ps === 'not_payable_yet' && c.hold_until && <span className="block">{c.hold_reason ? `On hold: ${c.hold_reason}` : `Approves ${formatDate(c.hold_until)}`}</span>}
                        {(st === 'refunded' || st === 'reversed') && c.reversal_reason && <span className="block">{c.reversal_reason}</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-3 text-xs text-mist">{program.commission_note} Rates are locked in at the time of each sale. A refund reduces or reverses the related commission; if it was already paid, the amount is deducted from your next payout.</p>
      </section>

      <PayoutHistorySection />
    </div>
  );
}
