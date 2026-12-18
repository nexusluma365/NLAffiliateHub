import { useEffect, useState } from 'react';
import { orderReference } from '../../../shared/commissionStatus';
import { PageHeader, Pagination, Spinner, StatusBadge } from '../../components/ui';
import { formatDate, formatMoney } from '../../lib/format';
import { supabase } from '../../lib/supabase';

interface Row {
  id: string; stripe_checkout_session_id: string; stripe_payment_intent_id: string | null; amount_cents: number; currency: string;
  tax_cents: number; discount_cents: number; stripe_fee_cents: number | null; net_amount_cents: number | null;
  payment_status: string; fulfillment_status: string; refunded_amount_cents: number; dispute_status: string | null; attribution_note: string | null; created_at: string;
  customers: { email: string } | null; products: { name: string } | null; affiliates: { public_id: string } | null;
  commissions: { amount_cents: number; status: string }[] | { amount_cents: number; status: string } | null;
  download_entitlements: { status: string; download_count: number }[] | { status: string; download_count: number } | null;
}
const PAGE = 50;
const one = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? v[0] ?? null : v);

export default function AdminOrders() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');

  useEffect(() => {
    (async () => {
      let q = supabase.from('orders')
        .select('*, customers(email), products(name), affiliates(public_id), commissions(amount_cents, status), download_entitlements(status, download_count)', { count: 'exact' })
        .order('created_at', { ascending: false }).range((page - 1) * PAGE, page * PAGE - 1);
      if (status) q = q.eq('payment_status', status);
      const s = query.trim();
      if (s) {
        if (/^[0-9a-f-]{36}$/i.test(s)) q = q.eq('id', s);
        else if (/^(cs|pi)_/.test(s)) q = q.or(`stripe_checkout_session_id.eq.${s},stripe_payment_intent_id.eq.${s}`);
        else if (/^NL-AF-/i.test(s)) {
          const { data } = await supabase.from('affiliates').select('id').eq('public_id', s.toUpperCase()).maybeSingle();
          q = q.eq('affiliate_id', (data?.id as string) ?? '00000000-0000-0000-0000-000000000000');
        } else {
          const [{ data: prods }, { data: custs }] = await Promise.all([
            supabase.from('products').select('id').ilike('name', `%${s.replace(/[%_]/g, '')}%`).limit(50),
            supabase.from('customers').select('id').ilike('email', `%${s.replace(/[%_]/g, '')}%`).limit(50),
          ]);
          const p = (prods ?? []).map((x) => x.id as string);
          const c = (custs ?? []).map((x) => x.id as string);
          q = q.or([p.length ? `product_id.in.(${p.join(',')})` : '', c.length ? `customer_id.in.(${c.join(',')})` : ''].filter(Boolean).join(',') || 'id.is.null');
        }
      }
      const { data, count } = await q;
      setRows((data as Row[]) ?? []);
      setTotal(count ?? 0);
    })();
  }, [page, status, query]);

  const stripeMode = (import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY ?? '').startsWith('pk_test') ? 'test/' : '';
  return (
    <div>
      <PageHeader title="Orders" description="Every Stripe-confirmed checkout with its fees, tax, affiliate commission and delivery status." />
      <form className="mb-4 flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); setQuery(search); setPage(1); }}>
        <input className="input w-80" placeholder="Order id, cs_/pi_ id, NL-AF id, product or email" aria-label="Search orders" value={search} onChange={(e) => setSearch(e.target.value)} />
        <button className="btn-secondary">Search</button>
        <select className="input w-48" aria-label="Payment status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
          <option value="">All payments</option>{['pending', 'paid', 'failed', 'refunded', 'partially_refunded', 'disputed', 'charged_back'].map((s) => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}
        </select>
      </form>
      {!rows ? <Spinner /> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Date</th><th>Product</th><th>Customer</th><th>Amount</th><th>Fee / tax</th><th>Payment</th><th>Delivery</th><th>Affiliate</th><th>Stripe</th></tr></thead>
            <tbody className="divide-y divide-line">
              {rows.map((r) => {
                const c = one(r.commissions);
                const ent = one(r.download_entitlements);
                return (
                  <tr key={r.id}>
                    <td className="whitespace-nowrap">{formatDate(r.created_at)}<div className="font-mono text-[10px] text-mist" title={r.id}>{orderReference(r.id)}</div></td>
                    <td>{r.products?.name}</td>
                    <td>{r.customers?.email ?? '—'}</td>
                    <td>{formatMoney(r.amount_cents, r.currency)}{r.refunded_amount_cents > 0 && <div className="text-xs text-red-300">−{formatMoney(r.refunded_amount_cents, r.currency)} refunded</div>}</td>
                    <td className="text-xs text-mist">{r.stripe_fee_cents != null ? `fee ${formatMoney(r.stripe_fee_cents, r.currency)}` : 'fee pending'}{r.tax_cents > 0 && <div>tax {formatMoney(r.tax_cents, r.currency)}</div>}</td>
                    <td><StatusBadge status={r.payment_status} />{r.dispute_status && <div className="text-xs text-mist">dispute {r.dispute_status}</div>}</td>
                    <td><StatusBadge status={ent?.status === 'active' ? r.fulfillment_status : ent?.status ?? r.fulfillment_status} />{ent && <div className="text-xs text-mist">{ent.download_count} download{ent.download_count === 1 ? '' : 's'}</div>}</td>
                    <td className="text-xs">{r.affiliates ? <><span className="font-mono text-sky">{r.affiliates.public_id}</span>{c && <div>{formatMoney(c.amount_cents, r.currency)} · {c.status}</div>}</> : r.attribution_note ? <span className="text-mist">{r.attribution_note.replace(/_/g, ' ')}</span> : '—'}</td>
                    <td>{r.stripe_payment_intent_id && <a className="text-xs underline" href={`https://dashboard.stripe.com/${stripeMode}payments/${r.stripe_payment_intent_id}`} target="_blank" rel="noopener noreferrer">View</a>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <Pagination page={page} pageSize={PAGE} total={total} onPage={setPage} />
        </div>
      )}
    </div>
  );
}
