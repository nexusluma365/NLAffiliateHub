import { useEffect, useMemo, useState } from 'react';
import { Alert, PageHeader, Spinner, StatusBadge } from '../../components/ui';
import { api } from '../../lib/api';
import { formatDate, formatMoney } from '../../lib/format';
import { supabase } from '../../lib/supabase';

interface Row {
  id: string; public_id: string; status: string; status_reason: string | null; website_url: string | null; promo_channel: string | null;
  payout_method: string; payout_email: string | null; stripe_payouts_enabled: boolean; application_date: string; approved_at: string | null;
  profiles: { full_name: string; email: string } | null;
}
interface Summary { affiliate_id: string; clicks: number; orders: number; sales_cents: number; commission_cents: number; available_cents: number; paid_cents: number; selected_products: string[] }

export default function AdminAffiliates() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [summary, setSummary] = useState<Map<string, Summary>>(new Map());
  const [filter, setFilter] = useState('');
  const [search, setSearch] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = async () => {
    let q = supabase.from('affiliates').select('id, public_id, status, status_reason, website_url, promo_channel, payout_method, payout_email, stripe_payouts_enabled, application_date, approved_at, profiles(full_name, email)').order('application_date', { ascending: false }).limit(2000);
    if (filter) q = q.eq('status', filter);
    const [{ data, error: err }, s] = await Promise.all([q, supabase.rpc('admin_affiliate_summary')]);
    if (err) setError(err.message);
    setRows((data as unknown as Row[]) ?? []);
    setSummary(new Map(((s.data as Summary[]) ?? []).map((x) => [x.affiliate_id, x])));
  };
  useEffect(() => void load(), [filter]); // eslint-disable-line react-hooks/exhaustive-deps

  const list = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!rows || !q) return rows;
    return rows.filter((r) => [r.public_id, r.profiles?.email, r.profiles?.full_name].some((v) => v?.toLowerCase().includes(q)));
  }, [rows, search]);

  // Status changes go through the server so the affiliate is notified and the change is audited.
  const setStatus = async (r: Row, action: 'approve' | 'reactivate' | 'suspend' | 'reject') => {
    setError(null);
    setNotice(null);
    let reason: string | undefined;
    if (action === 'suspend' || action === 'reject') {
      reason = window.prompt(`Reason for ${action === 'suspend' ? 'suspending' : 'rejecting'} ${r.profiles?.email ?? r.public_id} (kept in the audit log):`) ?? undefined;
      if (reason === undefined) return;
    }
    try {
      const res = await api<{ status: string }>('/api/admin/affiliates', { body: { affiliateId: r.id, action, ...(reason ? { reason } : {}) } });
      setNotice(`${r.public_id} is now ${res.status}.`);
    } catch (e) {
      setError((e as Error).message);
    }
    await load();
  };

  return (
    <div>
      <PageHeader title="Affiliates" description="Approve, suspend or reactivate affiliates. Suspended affiliates' links still redirect customers but no longer earn commissions." />
      {error && <div className="mb-3"><Alert kind="error">{error}</Alert></div>}
      {notice && <div className="mb-3"><Alert kind="success">{notice}</Alert></div>}
      <div className="my-4 flex flex-wrap gap-2">
        <input className="input w-72" placeholder="Search by ID, email or name" aria-label="Search affiliates" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select className="input w-48" aria-label="Status filter" value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="">All statuses</option><option value="pending">Pending</option><option value="active">Active</option><option value="suspended">Suspended</option><option value="rejected">Rejected</option>
        </select>
      </div>
      {!list ? <Spinner /> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Affiliate</th><th>Status</th><th>Promoting</th><th>Clicks</th><th>Sales</th><th>Commission</th><th>Available</th><th>Payout</th><th>Applied</th><th>Actions</th></tr></thead>
            <tbody className="divide-y divide-line">
              {list.map((r) => {
                const s = summary.get(r.id);
                return (
                  <tr key={r.id}>
                    <td><div className="font-mono text-xs text-sky">{r.public_id}</div><div>{r.profiles?.full_name}</div><div className="text-xs text-mist">{r.profiles?.email}</div>
                      {r.website_url && <a className="text-xs underline" href={r.website_url} target="_blank" rel="noopener noreferrer nofollow">{r.website_url}</a>}</td>
                    <td><StatusBadge status={r.status} />{r.status_reason && <div className="text-xs text-mist">{r.status_reason}</div>}</td>
                    <td className="text-xs">{s?.selected_products.length ? s.selected_products.join(', ') : '—'}</td>
                    <td>{s?.clicks ?? 0}</td>
                    <td>{s?.orders ?? 0}<div className="text-xs text-mist">{formatMoney(s?.sales_cents ?? 0)}</div></td>
                    <td>{formatMoney(s?.commission_cents ?? 0)}<div className="text-xs text-mist">paid {formatMoney(s?.paid_cents ?? 0)}</div></td>
                    <td className={(s?.available_cents ?? 0) < 0 ? 'text-red-300' : ''}>{formatMoney(s?.available_cents ?? 0)}</td>
                    <td className="text-xs">{r.payout_method === 'stripe_connect' ? (r.stripe_payouts_enabled ? 'Stripe ✓' : 'Stripe (incomplete)') : r.payout_method === 'manual' ? r.payout_email : <StatusBadge status="none" />}</td>
                    <td className="whitespace-nowrap">{formatDate(r.application_date)}</td>
                    <td className="space-x-2 whitespace-nowrap">
                      {r.status === 'pending' && <button className="text-sm underline" onClick={() => void setStatus(r, 'approve')}>Approve</button>}
                      {(r.status === 'suspended' || r.status === 'rejected') && <button className="text-sm underline" onClick={() => void setStatus(r, 'reactivate')}>Reactivate</button>}
                      {r.status === 'active' && <button className="text-sm text-red-300 underline" onClick={() => void setStatus(r, 'suspend')}>Suspend</button>}
                      {r.status === 'pending' && <button className="text-sm text-red-300 underline" onClick={() => void setStatus(r, 'reject')}>Reject</button>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
