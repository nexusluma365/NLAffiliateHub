import { useEffect, useState } from 'react';
import { PageHeader, Pagination, Spinner, StatusBadge } from '../../components/ui';
import { formatDate, formatMoney } from '../../lib/format';
import { supabase } from '../../lib/supabase';

interface Row {
  id: string; stripe_checkout_session_id: string; stripe_payment_intent_id: string | null; amount_cents: number; currency: string; payment_status: string;
  fulfillment_status: string; refunded_amount_cents: number; rewardful_referral_id: string | null; created_at: string;
  customers: { email: string } | null; products: { name: string } | null; referral_attributions: { attribution_status: string }[] | { attribution_status: string } | null;
}
const PAGE = 50;

export default function AdminOrders() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  useEffect(() => {
    let q = supabase.from('orders').select('*, customers(email), products(name), referral_attributions(attribution_status)', { count: 'exact' }).order('created_at', { ascending: false }).range((page - 1) * PAGE, page * PAGE - 1);
    if (status) q = q.eq('payment_status', status);
    q.then(({ data, count }) => { setRows((data as Row[]) ?? []); setTotal(count ?? 0); });
  }, [page, status]);
  const attr = (r: Row) => (Array.isArray(r.referral_attributions) ? r.referral_attributions[0] : r.referral_attributions)?.attribution_status;
  const stripeMode = (import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY ?? '').startsWith('pk_test') ? 'test/' : '';
  return (
    <div>
      <PageHeader title="Orders" />
      <select className="input mb-4 w-48" aria-label="Payment status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
        <option value="">All</option>{['pending', 'paid', 'failed', 'refunded', 'partially_refunded', 'disputed'].map((s) => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}
      </select>
      {!rows ? <Spinner /> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Date</th><th>Product</th><th>Customer</th><th>Amount</th><th>Payment</th><th>Fulfilment</th><th>Referral</th><th>Stripe</th></tr></thead>
            <tbody className="divide-y divide-line">
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>{formatDate(r.created_at)}</td>
                  <td>{r.products?.name}</td>
                  <td>{r.customers?.email ?? '—'}</td>
                  <td>{formatMoney(r.amount_cents, r.currency)}{r.refunded_amount_cents > 0 && <div className="text-xs text-red-300">−{formatMoney(r.refunded_amount_cents, r.currency)}</div>}</td>
                  <td><StatusBadge status={r.payment_status} /></td>
                  <td><StatusBadge status={r.fulfillment_status} /></td>
                  <td>{r.rewardful_referral_id ? <StatusBadge status={attr(r) ?? 'submitted'} /> : '—'}</td>
                  <td>{r.stripe_payment_intent_id && <a className="text-xs underline" href={`https://dashboard.stripe.com/${stripeMode}payments/${r.stripe_payment_intent_id}`} target="_blank" rel="noopener noreferrer">View</a>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pagination page={page} pageSize={PAGE} total={total} onPage={setPage} />
        </div>
      )}
    </div>
  );
}
