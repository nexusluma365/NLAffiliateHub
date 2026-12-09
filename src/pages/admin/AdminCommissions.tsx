import { useEffect, useState } from 'react';
import { Alert, CommissionBadge, PageHeader, Pagination, Spinner } from '../../components/ui';
import { api } from '../../lib/api';
import { formatCommission, formatDate, formatMoney } from '../../lib/format';
import { supabase } from '../../lib/supabase';
import type { CommissionRow } from '../../lib/types';

type Row = CommissionRow & { affiliates: { public_id: string; profiles: { email: string } | null } | null };
const PAGE = 50;

export default function AdminCommissions() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  const load = async () => {
    let q = supabase.from('commissions').select('*, products(name), affiliates(public_id, profiles(email))', { count: 'exact' })
      .order('created_at', { ascending: false }).range((page - 1) * PAGE, page * PAGE - 1);
    if (status) q = q.eq('status', status);
    const { data, count, error } = await q;
    if (error) setMsg({ kind: 'error', text: error.message });
    setRows((data as unknown as Row[]) ?? []);
    setTotal(count ?? 0);
  };
  useEffect(() => void load(), [page, status]); // eslint-disable-line react-hooks/exhaustive-deps

  const act = async (c: Row, action: 'approve' | 'reverse') => {
    let reason: string | undefined;
    if (action === 'reverse') {
      reason = window.prompt(`Reverse ${formatMoney(c.amount_cents, c.currency)} for ${c.affiliates?.public_id}? Enter the reason (shown in the audit log):`) ?? undefined;
      if (!reason) return;
    }
    setBusy(c.id);
    setMsg(null);
    try {
      await api('/api/admin/commissions', { body: { action, commissionId: c.id, ...(reason ? { reason } : {}) } });
      setMsg({ kind: 'success', text: action === 'approve' ? 'Commission approved.' : 'Commission reversed.' });
      await load();
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader title="Commissions" description="Created automatically when Stripe confirms a referred purchase. Rates are snapshots from the time of sale. Refunds and chargebacks adjust them automatically." />
      <Alert kind="info">Pending commissions approve automatically after the holding period (Settings → Program). Approve early or reverse here when you review suspicious activity; every action is audited.</Alert>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      <select className="input w-48" aria-label="Status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
        <option value="">All statuses</option>{['pending', 'approved', 'scheduled', 'paid', 'reversed'].map((s) => <option key={s} value={s}>{s}</option>)}
      </select>
      {!rows ? <Spinner /> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Date</th><th>Affiliate</th><th>Product</th><th>Sale</th><th>Rate</th><th>Commission</th><th>Status</th><th>Hold</th><th>Actions</th></tr></thead>
            <tbody className="divide-y divide-line">
              {rows.map((c) => (
                <tr key={c.id}>
                  <td className="whitespace-nowrap">{formatDate(c.created_at)}</td>
                  <td><span className="font-mono text-xs text-sky">{c.affiliates?.public_id}</span><div className="text-xs text-mist">{c.affiliates?.profiles?.email}</div></td>
                  <td>{c.products?.name}</td>
                  <td>{formatMoney(c.basis_cents, c.currency)}</td>
                  <td className="text-xs">{formatCommission(c.commission_type, c.commission_value, c.currency)}</td>
                  <td className="font-semibold">{formatMoney(c.amount_cents, c.currency)}{c.amount_cents !== c.original_amount_cents && <div className="text-xs font-normal text-mist">of {formatMoney(c.original_amount_cents, c.currency)}</div>}</td>
                  <td><CommissionBadge status={c.status} />{c.reversal_reason && <div className="text-xs text-mist">{c.reversal_reason}</div>}</td>
                  <td className="text-xs text-mist">{c.status === 'pending' ? (c.hold_reason ?? (c.hold_until ? `until ${formatDate(c.hold_until)}` : 'review')) : '—'}</td>
                  <td className="space-x-2 whitespace-nowrap">
                    {c.status === 'pending' && <button className="text-sm underline" disabled={busy === c.id} onClick={() => void act(c, 'approve')}>Approve</button>}
                    {c.status !== 'reversed' && <button className="text-sm text-red-300 underline" disabled={busy === c.id} onClick={() => void act(c, 'reverse')}>Reverse</button>}
                  </td>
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
