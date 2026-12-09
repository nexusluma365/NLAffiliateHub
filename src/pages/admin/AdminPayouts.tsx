import { useEffect, useState } from 'react';
import { Icon } from '../../components/icons';
import { Alert, PageHeader, Skeleton, Stat, StatusBadge } from '../../components/ui';
import { api } from '../../lib/api';
import { formatDate, formatMoney } from '../../lib/format';
import { supabase } from '../../lib/supabase';
import type { PayoutRow, ProgramSettings } from '../../lib/types';

interface Balance { affiliate_id: string; currency: string; available_cents: number; pending_cents: number; in_flight: boolean }
interface Aff { id: string; public_id: string; status: string; payout_method: string; payout_email: string | null; stripe_payouts_enabled: boolean; profiles: { email: string } | null }
type Payout = PayoutRow & { affiliates: { public_id: string } | null };
type RunResult = { affiliateId: string; publicId: string; outcome: string; amountCents: number; reason?: string; payoutEmail?: string };

export default function AdminPayouts() {
  const [balances, setBalances] = useState<Balance[] | null>(null);
  const [affs, setAffs] = useState<Map<string, Aff>>(new Map());
  const [payouts, setPayouts] = useState<Payout[] | null>(null);
  const [settings, setSettings] = useState<ProgramSettings | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ kind: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [results, setResults] = useState<RunResult[] | null>(null);

  const load = async () => {
    const [b, a, p, s] = await Promise.all([
      supabase.rpc('admin_payout_balances'),
      supabase.from('affiliates').select('id, public_id, status, payout_method, payout_email, stripe_payouts_enabled, profiles(email)').limit(5000),
      supabase.from('payouts').select('*, affiliates(public_id)').order('created_at', { ascending: false }).limit(200),
      supabase.from('program_settings').select('*').maybeSingle(),
    ]);
    if (b.error) setMsg({ kind: 'error', text: b.error.message });
    setBalances(((b.data as Balance[]) ?? []).filter((x) => x.available_cents !== 0 || x.pending_cents !== 0 || x.in_flight));
    setAffs(new Map(((a.data as unknown as Aff[]) ?? []).map((x) => [x.id, x])));
    setPayouts((p.data as unknown as Payout[]) ?? []);
    setSettings((s.data as ProgramSettings) ?? null);
  };
  useEffect(() => void load(), []);

  const run = async (affiliateId?: string) => {
    if (!affiliateId && !window.confirm('Create payouts for every affiliate whose available balance meets the minimum? Stripe Connect payouts are transferred immediately from your Stripe balance.')) return;
    setBusy(affiliateId ?? 'all');
    setMsg(null);
    try {
      const r = await api<{ results: RunResult[] }>('/api/admin/payouts', { body: { action: 'run', ...(affiliateId ? { affiliateId } : {}) } });
      setResults(r.results);
      const paid = r.results.filter((x) => x.outcome === 'paid').length;
      const manual = r.results.filter((x) => x.outcome === 'awaiting_manual_payment').length;
      const failed = r.results.filter((x) => x.outcome === 'failed').length;
      setMsg({ kind: failed ? 'error' : 'success', text: `${paid} sent via Stripe · ${manual} awaiting manual payment · ${failed} failed · ${r.results.length - paid - manual - failed} skipped.` });
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message });
    } finally {
      setBusy(null);
      await load();
    }
  };

  const markPaid = async (p: Payout) => {
    const reference = window.prompt(`Record the payment of ${formatMoney(p.amount_cents, p.currency)} to ${p.affiliates?.public_id}. Payment reference (e.g. PayPal transaction ID):`);
    if (!reference) return;
    setBusy(p.id);
    try {
      await api('/api/admin/payouts', { body: { action: 'mark_paid', payoutId: p.id, reference } });
      setMsg({ kind: 'success', text: 'Payout recorded as paid. The affiliate has been notified.' });
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message });
    } finally {
      setBusy(null);
      await load();
    }
  };

  const cancel = async (p: Payout) => {
    const reason = window.prompt('Cancel this payout and return the balance to the affiliate? Reason:');
    if (reason === null) return;
    setBusy(p.id);
    try {
      await api('/api/admin/payouts', { body: { action: 'cancel', payoutId: p.id, reason } });
      setMsg({ kind: 'info', text: 'Payout cancelled; the balance is available again.' });
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message });
    } finally {
      setBusy(null);
      await load();
    }
  };

  const min = settings?.payout_minimum_cents ?? 2500;
  const due = (balances ?? []).filter((b) => b.available_cents >= min && !b.in_flight);
  const processing = (payouts ?? []).filter((p) => p.status === 'processing');
  const paid90 = (payouts ?? []).filter((p) => p.status === 'paid' && p.paid_at && Date.now() - Date.parse(p.paid_at) < 90 * 86_400_000);
  const sum = (xs: { amount_cents?: number; available_cents?: number }[]) => xs.reduce((a, x) => a + (x.amount_cents ?? x.available_cents ?? 0), 0);
  const methodOf = (id: string) => {
    const a = affs.get(id);
    if (!a) return '—';
    if (a.payout_method === 'stripe_connect') return a.stripe_payouts_enabled ? 'Stripe' : 'Stripe (incomplete)';
    if (a.payout_method === 'manual') return `Manual · ${a.payout_email}`;
    return 'Not set up';
  };

  return (
    <div className="space-y-8">
      <PageHeader eyebrow="Earnings" title="Payouts" description="Commission accounting is separate from moving money. Payouts pay out approved balances; refunds after payout are deducted from the next one.">
        <button className="btn-primary btn-sm" disabled={busy !== null || due.length === 0} onClick={() => void run()}><Icon name="wallet" className="h-4 w-4" />{busy === 'all' ? 'Running…' : `Run payouts (${due.length})`}</button>
      </PageHeader>
      <Alert kind="info">
        Stripe Checkout does not split payments: all sales land in your Stripe balance. <strong>Stripe Connect</strong> payouts transfer from that balance to the affiliate's Stripe account immediately (Stripe then deposits to their bank on its schedule).
        <strong> Manual</strong> payouts stay “processing” until you pay the affiliate (e.g. PayPal) and record the reference here. Minimum payout: {formatMoney(min)}.
      </Alert>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}

      <section aria-label="Totals" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat icon="check" label="Due now" value={balances ? formatMoney(sum(due)) : <Skeleton className="h-7 w-24" />} hint={`${due.length} affiliate(s) at or above the minimum`} />
        <Stat icon="clock" label="Pending (holding period)" value={balances ? formatMoney((balances ?? []).reduce((a, b) => a + b.pending_cents, 0)) : <Skeleton className="h-7 w-24" />} />
        <Stat icon="refresh" label="Processing" value={payouts ? formatMoney(sum(processing)) : <Skeleton className="h-7 w-24" />} hint={`${processing.length} payout(s)`} />
        <Stat icon="wallet" label="Paid (90 days)" value={payouts ? formatMoney(sum(paid90)) : <Skeleton className="h-7 w-24" />} />
      </section>

      {results && results.some((r) => r.outcome === 'skipped' || r.outcome === 'failed') && (
        <section className="card p-4" aria-labelledby="skip-title">
          <h2 id="skip-title" className="font-semibold text-white">Not paid in the last run</h2>
          <ul className="mt-2 space-y-1 text-sm text-mist">{results.filter((r) => r.outcome === 'skipped' || r.outcome === 'failed').map((r) => <li key={r.affiliateId}><span className="font-mono text-sky">{r.publicId}</span> · {formatMoney(r.amountCents)} · {r.reason}</li>)}</ul>
        </section>
      )}

      <section aria-labelledby="bal-title">
        <h2 id="bal-title" className="h2 mb-3">Balances by affiliate</h2>
        {!balances ? <Skeleton className="h-32 w-full" /> : balances.length === 0 ? <p className="muted">No balances yet.</p> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Affiliate</th><th>Available</th><th>Pending</th><th>Payout method</th><th></th></tr></thead>
              <tbody className="divide-y divide-line">
                {balances.sort((a, b) => b.available_cents - a.available_cents).map((b) => (
                  <tr key={b.affiliate_id}>
                    <td><span className="font-mono text-xs text-sky">{affs.get(b.affiliate_id)?.public_id}</span><div className="text-xs text-mist">{affs.get(b.affiliate_id)?.profiles?.email}</div></td>
                    <td className={b.available_cents < 0 ? 'text-red-300' : 'font-semibold'}>{formatMoney(b.available_cents)}</td>
                    <td>{formatMoney(b.pending_cents)}</td>
                    <td className="text-xs">{methodOf(b.affiliate_id)}</td>
                    <td>{b.in_flight ? <StatusBadge status="processing" /> : b.available_cents >= min && <button className="btn-secondary btn-sm" disabled={busy !== null} onClick={() => void run(b.affiliate_id)}>{busy === b.affiliate_id ? 'Paying…' : 'Pay now'}</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section aria-labelledby="hist-title">
        <h2 id="hist-title" className="h2 mb-3">Payout history</h2>
        {!payouts ? <Skeleton className="h-32 w-full" /> : payouts.length === 0 ? <p className="muted">No payouts yet.</p> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Created</th><th>Affiliate</th><th>Amount</th><th>Method</th><th>Status</th><th>Reference</th><th>Actions</th></tr></thead>
              <tbody className="divide-y divide-line">
                {payouts.map((p) => (
                  <tr key={p.id}>
                    <td className="whitespace-nowrap">{formatDate(p.created_at)}</td>
                    <td className="font-mono text-xs text-sky">{p.affiliates?.public_id}</td>
                    <td className="font-semibold">{formatMoney(p.amount_cents, p.currency)}</td>
                    <td>{p.method === 'stripe_connect' ? 'Stripe' : 'Manual'}{p.method === 'manual' && p.status === 'processing' && <div className="text-xs text-mist">{affs.get(p.affiliate_id)?.payout_email}</div>}</td>
                    <td><StatusBadge status={p.status} />{p.status === 'paid' && p.method === 'stripe_connect' && <div className="text-xs text-mist">{p.bank_paid_at ? `bank deposit ${formatDate(p.bank_paid_at)}` : 'bank deposit pending'}</div>}{p.failure_reason && <div className="max-w-xs text-xs text-mist">{p.failure_reason}</div>}</td>
                    <td className="font-mono text-xs">{p.stripe_transfer_id ?? p.external_reference ?? '—'}{p.paid_at && <div className="font-sans text-mist">{formatDate(p.paid_at)}</div>}</td>
                    <td className="space-x-2 whitespace-nowrap">
                      {p.status === 'processing' && p.method === 'manual' && <button className="text-sm underline" disabled={busy !== null} onClick={() => void markPaid(p)}>Mark paid</button>}
                      {p.status === 'processing' && !p.stripe_transfer_id && <button className="text-sm text-red-300 underline" disabled={busy !== null} onClick={() => void cancel(p)}>Cancel</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
