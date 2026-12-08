import { useCallback, useEffect, useMemo, useState } from 'react';
import { Icon } from '../../components/icons';
import { Alert, EmptyState, PageHeader, Skeleton, Stat, StatusBadge } from '../../components/ui';
import { api } from '../../lib/api';
import { formatDate, formatMoney } from '../../lib/format';
import { supabase } from '../../lib/supabase';

interface Row {
  id: string; affiliate_id: string | null; amount_cents: number; currency: string; status: string;
  provider_payout_id: string | null; due_at: string | null; paid_at: string | null;
  affiliates: { payout_setup_status: string; profiles: { full_name: string; email: string } | null } | null;
}

interface Group { key: string; name: string; email: string; payoutReady: boolean; cents: number; count: number; date: string | null }

function group(rows: Row[], by: (r: Row) => string): Group[] {
  const m = new Map<string, Group>();
  for (const r of rows) {
    const key = by(r);
    const g = m.get(key) ?? {
      key, name: r.affiliates?.profiles?.full_name || 'Unlinked affiliate', email: r.affiliates?.profiles?.email ?? '—',
      payoutReady: r.affiliates?.payout_setup_status === 'complete', cents: 0, count: 0, date: null,
    };
    g.cents += r.amount_cents;
    g.count++;
    const d = r.paid_at ?? r.due_at;
    if (d && (!g.date || d > g.date)) g.date = d;
    m.set(key, g);
  }
  return [...m.values()].sort((a, b) => b.cents - a.cents);
}

/**
 * Payout overview. Money is never moved from this site: Rewardful records commissions and the
 * administrator authorises each payout batch in Rewardful (PayPal mass payouts or Wise).
 */
export default function AdminPayouts() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const load = useCallback(async () => {
    const since = new Date(Date.now() - 90 * 86_400_000).toISOString();
    const { data, error } = await supabase.from('commission_snapshots')
      .select('id, affiliate_id, amount_cents, currency, status, provider_payout_id, due_at, paid_at, affiliates(payout_setup_status, profiles(full_name, email))')
      .or(`status.in.(approved,scheduled),and(status.eq.paid,paid_at.gte.${since})`).limit(5000);
    if (error) setMsg({ kind: 'error', text: error.message });
    setRows((data as unknown as Row[]) ?? []);
  }, []);
  useEffect(() => void load(), [load]);

  const due = useMemo(() => group((rows ?? []).filter((r) => r.status === 'approved'), (r) => r.affiliate_id ?? 'none'), [rows]);
  const processing = useMemo(() => group((rows ?? []).filter((r) => r.status === 'scheduled'), (r) => r.provider_payout_id ?? r.affiliate_id ?? 'none'), [rows]);
  const paid = useMemo(() => group((rows ?? []).filter((r) => r.status === 'paid'), (r) => r.provider_payout_id ?? r.affiliate_id ?? 'none'), [rows]);
  const sum = (g: Group[]) => g.reduce((a, x) => a + x.cents, 0);
  const blocked = due.filter((g) => !g.payoutReady);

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

  const table = (list: Group[], dateLabel: string, ref: boolean) => (
    <div className="table-wrap">
      <table className="table">
        <thead><tr><th scope="col">Affiliate</th><th scope="col">Commissions</th><th scope="col">Amount</th><th scope="col">{dateLabel}</th><th scope="col">Payout method</th>{ref && <th scope="col">Payout reference</th>}</tr></thead>
        <tbody className="divide-y divide-line">
          {list.map((g) => (
            <tr key={g.key}>
              <td><span className="block text-white">{g.name}</span><span className="text-xs text-mist">{g.email}</span></td>
              <td>{g.count}</td>
              <td className="font-semibold">{formatMoney(g.cents)}</td>
              <td className="text-mist">{formatDate(g.date)}</td>
              <td>{g.payoutReady ? <StatusBadge status="complete" /> : <StatusBadge status="not_started" />}</td>
              {ref && <td className="font-mono text-xs text-mist">{g.key.startsWith('po_') || g.key.length > 20 ? g.key : '—'}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  return (
    <div className="space-y-8">
      <PageHeader eyebrow="Earnings" title="Payouts" description="What affiliates are owed, what is being paid, and what has been paid. Figures come from Rewardful, the system of record.">
        <button className="btn-secondary btn-sm" disabled={busy} onClick={() => void sync()}><Icon name="refresh" className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} />{busy ? 'Syncing…' : 'Sync from Rewardful'}</button>
        <a className="btn-primary btn-sm" href="https://app.getrewardful.com/" target="_blank" rel="noopener noreferrer">Open Rewardful payouts <Icon name="external" className="h-4 w-4" /></a>
      </PageHeader>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      <Alert kind="info">
        How payouts work: commissions are <strong>pending</strong> during the refund window, then become <strong>due</strong> (approved). You review and authorise each payout batch in Rewardful (PayPal mass payouts or Wise).
        This site never moves money and never marks a commission paid; it shows <strong>Paid</strong> only after Rewardful confirms the payout.
      </Alert>

      <section aria-label="Payout totals" className="grid gap-4 sm:grid-cols-3">
        <Stat icon="check" label="Due now" value={rows ? formatMoney(sum(due)) : <Skeleton className="h-7 w-24" />} hint={`${due.length} affiliate(s) — authorise in Rewardful`} />
        <Stat icon="refresh" label="Payout processing" value={rows ? formatMoney(sum(processing)) : <Skeleton className="h-7 w-24" />} hint="Sent, awaiting confirmation" />
        <Stat icon="wallet" label="Paid (90 days)" value={rows ? formatMoney(sum(paid)) : <Skeleton className="h-7 w-24" />} hint="Confirmed by Rewardful" />
      </section>

      {blocked.length > 0 && (
        <Alert kind="warning">{blocked.length} affiliate(s) with due commissions have no payout method on file ({formatMoney(sum(blocked))}). They are reminded on their dashboard; Rewardful cannot pay them until they add PayPal or Wise details.</Alert>
      )}

      <section aria-labelledby="due-title">
        <h2 id="due-title" className="h2 mb-3">Due for payout</h2>
        {!rows ? <Skeleton className="h-24 w-full" /> : due.length ? table(due, 'Latest due date', false)
          : <EmptyState icon="wallet" title="Nothing is due">Approved commissions appear here once their refund window has passed.</EmptyState>}
      </section>
      {processing.length > 0 && (
        <section aria-labelledby="proc-title"><h2 id="proc-title" className="h2 mb-3">Processing</h2>{table(processing, 'Due date', true)}</section>
      )}
      <section aria-labelledby="paid-title">
        <h2 id="paid-title" className="h2 mb-3">Paid in the last 90 days</h2>
        {!rows ? <Skeleton className="h-24 w-full" /> : paid.length ? table(paid, 'Paid on', true) : <p className="text-sm text-mist">No confirmed payouts in the last 90 days.</p>}
      </section>
    </div>
  );
}
