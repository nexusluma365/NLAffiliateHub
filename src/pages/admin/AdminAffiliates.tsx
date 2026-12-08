import { useEffect, useState } from 'react';
import { Alert, PageHeader, Spinner, StatusBadge } from '../../components/ui';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { supabase } from '../../lib/supabase';

interface Row {
  id: string; status: string; rewardful_affiliate_id: string | null; rewardful_campaign_id: string | null; website_url: string | null; promo_channel: string | null;
  payout_setup_status: string; provisioning_status: string; last_provision_error: string | null; application_date: string; approved_at: string | null;
  profiles: { full_name: string; email: string } | null;
}

export default function AdminAffiliates() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [filter, setFilter] = useState('');
  const [error, setError] = useState<string | null>(null);
  const load = async () => {
    let q = supabase.from('affiliates').select('*, profiles(full_name, email)').order('application_date', { ascending: false }).limit(1000);
    if (filter) q = q.eq('status', filter);
    const { data, error: err } = await q;
    if (err) setError(err.message);
    setRows((data as Row[]) ?? []);
  };
  useEffect(() => void load(), [filter]); // eslint-disable-line react-hooks/exhaustive-deps

  const [notice, setNotice] = useState<string | null>(null);
  // Status changes go through the server: approval provisions Rewardful, issues pending links and emails the affiliate.
  const setStatus = async (r: Row, status: 'active' | 'suspended' | 'rejected') => {
    setError(null);
    setNotice(null);
    const action = status === 'active' ? (r.status === 'suspended' ? 'reactivate' : 'approve') : status === 'suspended' ? 'suspend' : 'reject';
    try {
      const res = await api<{ status: string; provisioning: string }>('/api/admin/affiliates', { body: { affiliateId: r.id, action } });
      setNotice(res.provisioning === 'failed'
        ? 'Approved, but creating the Rewardful identity failed — see the error in the table. The affiliate can retry from their dashboard.'
        : `${r.profiles?.email ?? 'Affiliate'} is now ${res.status}.`);
    } catch (e) {
      setError((e as Error).message);
    }
    await load();
  };

  return (
    <div>
      <PageHeader title="Affiliates" />
      <Alert kind="info">Approving an affiliate activates their account, creates their Rewardful identity, issues links for products they already chose, and emails them. Suspending here does not disable them in Rewardful — also disable them in the Rewardful dashboard to stop tracking.</Alert>
      {error && <div className="mt-3"><Alert kind="error">{error}</Alert></div>}
      {notice && <div className="mt-3"><Alert kind="success">{notice}</Alert></div>}
      <select className="input my-4 w-48" aria-label="Status filter" value={filter} onChange={(e) => setFilter(e.target.value)}>
        <option value="">All</option><option value="pending">Pending</option><option value="active">Active</option><option value="suspended">Suspended</option><option value="rejected">Rejected</option>
      </select>
      {!rows ? <Spinner /> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Affiliate</th><th>Status</th><th>Channel</th><th>Rewardful</th><th>Payout setup</th><th>Applied</th><th>Actions</th></tr></thead>
            <tbody className="divide-y divide-line">
              {rows.map((r) => (
                <tr key={r.id}>
                  <td><div>{r.profiles?.full_name}</div><div className="text-xs text-mist">{r.profiles?.email}</div>{r.website_url && <a className="text-xs underline" href={r.website_url} target="_blank" rel="noopener noreferrer nofollow">{r.website_url}</a>}</td>
                  <td><StatusBadge status={r.status} /></td>
                  <td>{r.promo_channel?.replace(/_/g, ' ') ?? '—'}</td>
                  <td className="text-xs">{r.rewardful_affiliate_id ? <span className="font-mono">{r.rewardful_affiliate_id.slice(0, 8)}…</span> : <StatusBadge status={r.provisioning_status} />}{r.last_provision_error && <div className="text-red-300">{r.last_provision_error}</div>}</td>
                  <td>{r.payout_setup_status.replace(/_/g, ' ')}</td>
                  <td>{formatDate(r.application_date)}</td>
                  <td className="space-x-2 whitespace-nowrap">
                    {r.status !== 'active' && <button className="text-sm underline" onClick={() => void setStatus(r, 'active')}>Approve</button>}
                    {r.status === 'active' && <button className="text-sm text-red-300 underline" onClick={() => void setStatus(r, 'suspended')}>Suspend</button>}
                    {r.status === 'pending' && <button className="text-sm text-red-300 underline" onClick={() => void setStatus(r, 'rejected')}>Reject</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
