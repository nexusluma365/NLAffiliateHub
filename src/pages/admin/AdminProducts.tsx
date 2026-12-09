import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Alert, Badge, CopyButton, PageHeader, Spinner, StatusBadge } from '../../components/ui';
import { formatCommission, formatDate, formatMoney } from '../../lib/format';
import { supabase } from '../../lib/supabase';
import type { ProductRow } from '../../lib/types';

export default function AdminProducts() {
  const [rows, setRows] = useState<ProductRow[] | null>(null);
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    let query = supabase.from('products').select('*').order('updated_at', { ascending: false }).limit(500);
    if (status) query = query.eq('status', status);
    const { data, error: err } = await query;
    if (err) setError(err.message);
    setRows((data as ProductRow[]) ?? []);
  };
  useEffect(() => void load(), [status]); // eslint-disable-line react-hooks/exhaustive-deps

  const remove = async (p: ProductRow) => {
    if (!confirm(`Delete draft “${p.name}”? This cannot be undone.`)) return;
    const { error: err } = await supabase.from('products').delete().eq('id', p.id);
    if (err) setError(err.code === '23503' ? 'This product has orders and cannot be deleted — archive it instead.' : err.message);
    await load();
  };

  const list = rows?.filter((r) => !q || r.name.toLowerCase().includes(q.toLowerCase())) ?? null;
  return (
    <div>
      <PageHeader title="Products"><Link className="btn-primary" to="/admin/products/new">New product</Link></PageHeader>
      {error && <Alert kind="error">{error}</Alert>}
      <div className="mb-4 flex flex-wrap gap-3">
        <input className="input w-64" placeholder="Search" aria-label="Search products" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="input w-48" aria-label="Status filter" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All statuses</option><option value="draft">Draft</option><option value="ready_for_review">Ready for review</option><option value="published">Published</option><option value="archived">Archived</option>
        </select>
      </div>
      {!list ? <Spinner /> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Name</th><th>Status</th><th>Price</th><th>Commission</th><th>Pay URL</th><th>Updated</th><th /></tr></thead>
            <tbody className="divide-y divide-line">
              {list.map((p) => (
                <tr key={p.id}>
                  <td><Link className="underline" to={`/admin/products/${p.id}/edit`}>{p.name}</Link> {p.is_sample && <Badge tone="amber">Sample</Badge>} {p.featured && <Badge tone="indigo">Featured</Badge>}</td>
                  <td><StatusBadge status={p.status} /></td>
                  <td>{formatMoney(p.price_cents, p.currency)}</td>
                  <td>{formatCommission(p.commission_type, p.commission_value, p.currency)}</td>
                  <td><CopyButton text={`${window.location.origin}/pay/${p.slug}`} label="Copy Pay URL" copiedLabel="Copied" className="btn-ghost btn-sm" toastText="Pay URL copied" /></td>
                  <td>{formatDate(p.updated_at)}</td>
                  <td>{(p.status === 'draft' || p.is_sample) && <button className="text-sm text-red-300 underline" onClick={() => void remove(p)}>Delete</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
