import { useEffect, useState } from 'react';
import { COMMISSION_STATUS_LABELS, type CommissionUiStatus } from '../../../shared/commissionStatus';
import { Alert, CommissionBadge, PageHeader, Spinner, Stat } from '../../components/ui';
import { api } from '../../lib/api';
import { formatDate, formatMoney } from '../../lib/format';
import { supabase } from '../../lib/supabase';
import type { CommissionRow } from '../../lib/types';

type Row = CommissionRow & { provider_payout_id: string | null; affiliates: { profiles: { full_name: string; email: string } | null } | null; products: { name: string } | null };

export default function AdminCommissions() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [state, setState] = useState<{ last_synced_at: string | null; last_status: string | null; last_error: string | null } | null>(null);
  const [filter, setFilter] = useState<CommissionUiStatus | ''>('');
  const [msg, setMsg] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    let q = supabase.from('commission_snapshots').select('*, affiliates(profiles(full_name, email)), products(name)').order('last_synced_at', { ascending: false }).limit(1000);
    if (filter) q = q.eq('status', filter);
    const [{ data }, { data: s }] = await Promise.all([q, supabase.from('sync_state').select('*').eq('key', 'rewardful_commissions').maybeSingle()]);
    setRows((data as Row[]) ?? []);
    setState(s as never);
  };
  useEffect(() => void load(), [filter]); // eslint-disable-line react-hooks/exhaustive-deps

  const sync = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await api<{ commissions: number; payouts: number }>('/api/admin/rewardful/sync', { body: {} });
      setMsg({ kind: 'success', text: `Synchronized ${r.commissions} commissions and ${r.payouts} in-flight payouts from Rewardful.` });
      await load();
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const total = (s: CommissionUiStatus) => (rows ?? []).filter((r) => r.status === s).reduce((a, r) => a + r.amount_cents, 0);
  const unmatched = (rows ?? []).filter((r) => !r.affiliate_id || !r.order_id).length;

  return (
    <div className="space-y-6">
      <PageHeader title="Commissions & reconciliation">
        <button className="btn-primary" disabled={busy} onClick={() => void sync()}>{busy ? 'Syncing…' : 'Sync from Rewardful'}</button>
      </PageHeader>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      <Alert kind="info">
        Rewardful is the system of record. Payouts are approved and sent from the Rewardful dashboard (PayPal / Wise, depending on your plan and setup). This page never marks
        commissions paid — they show as paid only once Rewardful reports them paid.
      </Alert>
      <p className="muted">Last sync: {formatDate(state?.last_synced_at)} · status: {state?.last_status ?? 'never run'}{state?.last_error ? ` · ${state.last_error}` : ''}</p>
      <div className="grid gap-4 sm:grid-cols-5">
        {(Object.keys(COMMISSION_STATUS_LABELS) as CommissionUiStatus[]).map((s) => <Stat key={s} label={s} value={rows ? formatMoney(total(s)) : '…'} />)}
      </div>
      {unmatched > 0 && <Alert kind="warning">{unmatched} commission(s) could not be matched to a local affiliate or order. Check that affiliates signed up through this site and that checkout passed the referral ID.</Alert>}
      <select className="input w-48" aria-label="Status filter" value={filter} onChange={(e) => setFilter(e.target.value as CommissionUiStatus | '')}>
        <option value="">All statuses</option>{(Object.keys(COMMISSION_STATUS_LABELS) as CommissionUiStatus[]).map((s) => <option key={s} value={s}>{s}</option>)}
      </select>
      {!rows ? <Spinner /> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Commission</th><th>Affiliate</th><th>Product</th><th>Amount</th><th>Status</th><th>Rewardful state</th><th>Payout</th><th>Synced</th></tr></thead>
            <tbody className="divide-y divide-line">
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="font-mono text-xs">{r.provider_commission_id}</td>
                  <td>{r.affiliates?.profiles?.full_name ?? <span className="text-amber-300">unmatched</span>}</td>
                  <td>{r.products?.name ?? '—'}</td>
                  <td>{formatMoney(r.amount_cents, r.currency)}</td>
                  <td><CommissionBadge status={r.status} /></td>
                  <td className="text-xs">{r.provider_state}</td>
                  <td className="font-mono text-xs">{r.provider_payout_id ?? '—'}</td>
                  <td className="text-xs">{formatDate(r.last_synced_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
