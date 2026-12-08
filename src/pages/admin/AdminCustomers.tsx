import { useEffect, useState } from 'react';
import { PageHeader, Pagination, Spinner } from '../../components/ui';
import { formatDate } from '../../lib/format';
import { supabase } from '../../lib/supabase';

interface Row { id: string; email: string; full_name: string | null; stripe_customer_id: string | null; created_at: string; orders: { count: number }[] }
const PAGE = 50;

export default function AdminCustomers() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [q, setQ] = useState('');
  useEffect(() => {
    let query = supabase.from('customers').select('*, orders(count)', { count: 'exact' }).order('created_at', { ascending: false }).range((page - 1) * PAGE, page * PAGE - 1);
    const term = q.trim().replace(/[%_,()]/g, '');
    if (term) query = query.ilike('email', `%${term}%`);
    query.then(({ data, count }) => { setRows((data as Row[]) ?? []); setTotal(count ?? 0); });
  }, [page, q]);
  return (
    <div>
      <PageHeader title="Customers" />
      <input className="input mb-4 w-72" placeholder="Search by email" aria-label="Search customers" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
      {!rows ? <Spinner /> : (
        <>
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Email</th><th>Name</th><th>Orders</th><th>Stripe customer</th><th>Since</th></tr></thead>
            <tbody className="divide-y divide-line">
              {rows.map((r) => <tr key={r.id}><td>{r.email}</td><td>{r.full_name ?? '—'}</td><td>{r.orders?.[0]?.count ?? 0}</td><td className="font-mono text-xs">{r.stripe_customer_id ?? '—'}</td><td>{formatDate(r.created_at)}</td></tr>)}
            </tbody>
          </table></div>
          <Pagination page={page} pageSize={PAGE} total={total} onPage={setPage} />
        </>
      )}
    </div>
  );
}
