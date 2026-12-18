import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Alert, Badge, CopyButton, PageHeader, Spinner, StatusBadge } from '../../components/ui';
import { formatCommission, formatDate, formatMoney } from '../../lib/format';
import { api } from '../../lib/api';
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

  const [notice, setNotice] = useState<string | null>(null);
  const remove = async (p: ProductRow) => {
    if (!confirm(`Remove “${p.name}”?\n\nIt leaves the marketplace and its payment link stops selling. If it has never sold it is deleted; if it has sales or affiliate history it is archived so your records stay intact.`)) return;
    setError(null);
    setNotice(null);
    try {
      const r = await api<{ outcome: 'deleted' | 'archived' }>('/api/admin/products/remove', { body: { productId: p.id } });
      setNotice(r.outcome === 'deleted' ? `“${p.name}” was deleted.` : `“${p.name}” was archived (it has sales history). You can restore it from its editor.`);
    } catch (e) {
      setError((e as Error).message);
    }
    await load();
  };

  const list = rows?.filter((r) => !q || r.name.toLowerCase().includes(q.toLowerCase())) ?? null;
  return (
    <div>
      <PageHeader title="Products" description="Upload, edit, publish or remove products. Each product has a permanent payment link for its sales page."><Link className="btn-primary" to="/admin/products/new">Add product</Link></PageHeader>
      {error && <Alert kind="error">{error}</Alert>}
      {notice && <div className="mb-4"><Alert kind="success">{notice}</Alert></div>}
      <div className="mb-4 flex flex-wrap gap-3">
        <input className="input w-64" placeholder="Search" aria-label="Search products" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="input w-48" aria-label="Status filter" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All statuses</option><option value="draft">Draft</option><option value="ready_for_review">Ready for review</option><option value="published">Published</option><option value="archived">Archived</option>
        </select>
      </div>
      {!list ? <Spinner /> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Name</th><th>Status</th><th>Price</th><th>Commission</th><th>Payment link</th><th>Updated</th><th /></tr></thead>
            <tbody className="divide-y divide-line">
              {list.map((p) => (
                <tr key={p.id}>
                  <td><Link className="underline" to={`/admin/products/${p.id}/edit`}>{p.name}</Link> {p.is_sample && <Badge tone="amber">Sample</Badge>} {p.featured && <Badge tone="indigo">Featured</Badge>}</td>
                  <td><StatusBadge status={p.status} /></td>
                  <td>{formatMoney(p.price_cents, p.currency)}</td>
                  <td>{formatCommission(p.commission_type, p.commission_value, p.currency)}</td>
                  <td><CopyButton text={`${window.location.origin}/pay/${p.slug}`} label="Copy payment link" copiedLabel="Copied" className="btn-ghost btn-sm" toastText="Payment link copied" /></td>
                  <td>{formatDate(p.updated_at)}</td>
                  <td className="whitespace-nowrap">{p.status !== 'archived' && <button className="text-sm text-red-300 underline" onClick={() => void remove(p)}>Remove</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
