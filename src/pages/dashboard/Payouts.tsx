import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Alert, EmptyState, Field, PageHeader, Skeleton, Stat, StatusBadge } from '../../components/ui';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { formatDate, formatMoney } from '../../lib/format';
import { useProgramSettings, usePayouts, useStats } from './hooks';

// Countries where Stripe can pay affiliates (same-country or cross-border recipient payouts).
// Anyone elsewhere can use PayPal / manual payout.
const PAYOUT_COUNTRIES: [string, string][] = [
  ['US', 'United States'], ['CA', 'Canada'], ['GB', 'United Kingdom'], ['AU', 'Australia'], ['NZ', 'New Zealand'],
  ['IE', 'Ireland'], ['DE', 'Germany'], ['FR', 'France'], ['ES', 'Spain'], ['IT', 'Italy'], ['NL', 'Netherlands'],
  ['BE', 'Belgium'], ['AT', 'Austria'], ['PT', 'Portugal'], ['SE', 'Sweden'], ['DK', 'Denmark'], ['NO', 'Norway'],
  ['FI', 'Finland'], ['CH', 'Switzerland'], ['PL', 'Poland'], ['MX', 'Mexico'], ['BR', 'Brazil'], ['JP', 'Japan'],
  ['SG', 'Singapore'], ['HK', 'Hong Kong'], ['IN', 'India'], ['PH', 'Philippines'], ['ZA', 'South Africa'],
  ['NG', 'Nigeria'], ['KE', 'Kenya'], ['GH', 'Ghana'], ['AE', 'United Arab Emirates'], ['IL', 'Israel'],
  ['CO', 'Colombia'], ['CL', 'Chile'], ['PE', 'Peru'], ['AR', 'Argentina'], ['JM', 'Jamaica'], ['TT', 'Trinidad and Tobago'],
];

export default function Payouts() {
  const { affiliate, profile, refresh } = useAuth();
  const settings = useProgramSettings();
  const payouts = usePayouts();
  const { stats } = useStats(30);
  const [params, setParams] = useSearchParams();
  const [email, setEmail] = useState(affiliate?.payout_email ?? profile?.email ?? '');
  const [country, setCountry] = useState('US');
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ kind: 'success' | 'error' | 'info'; text: string } | null>(null);
  const t = stats?.totals;

  // Returning from Stripe onboarding: re-read the account status from Stripe.
  useEffect(() => {
    const connect = params.get('connect');
    if (!connect) return;
    setParams({}, { replace: true });
    if (connect === 'refresh') {
      void startConnect();
      return;
    }
    setBusy('status');
    api<{ payoutsEnabled: boolean; detailsSubmitted: boolean }>('/api/affiliate/payouts/status', { body: {} })
      .then(async (s) => {
        await refresh();
        setMsg(s.payoutsEnabled
          ? { kind: 'success', text: 'Stripe payouts are set up. Approved commissions will be sent to your Stripe account.' }
          : { kind: 'info', text: s.detailsSubmitted ? 'Stripe is reviewing your details. Payouts start once Stripe enables your account.' : 'Your Stripe setup is not finished yet. Continue whenever you are ready.' });
      })
      .catch((e) => setMsg({ kind: 'error', text: (e as Error).message }))
      .finally(() => setBusy(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function startConnect() {
    setBusy('connect');
    setMsg(null);
    try {
      const r = await api<{ url: string }>('/api/affiliate/payouts/settings', { body: affiliate?.stripe_connect_account_id ? { method: 'stripe_connect' } : { method: 'stripe_connect', country } });
      window.location.assign(r.url);
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message });
      setBusy(null);
    }
  }

  const saveManual = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('manual');
    setMsg(null);
    try {
      await api('/api/affiliate/payouts/settings', { body: { method: 'manual', payoutEmail: email } });
      await refresh();
      setMsg({ kind: 'success', text: 'Payout email saved. Approved commissions will be paid to this address.' });
    } catch (err) {
      setMsg({ kind: 'error', text: (err as Error).message });
    } finally {
      setBusy(null);
    }
  };

  const openDashboard = async () => {
    setBusy('dash');
    try {
      const { url } = await api<{ url: string }>('/api/affiliate/payouts/dashboard', { body: {} });
      window.open(url, '_blank', 'noopener');
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  };

  const method = affiliate?.payout_method ?? 'none';
  return (
    <div className="space-y-8">
      <PageHeader eyebrow="Earnings" title="Payouts"
        description={`Approved commissions are paid out in batches once your available balance reaches ${formatMoney(settings?.payout_minimum_cents ?? 2500)}. Commissions are approved ${settings?.commission_hold_days ?? 30} days after each sale.`} />
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}

      <section aria-label="Balances" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat icon="clock" label="Pending" value={t ? formatMoney(t.pending_cents) : <Skeleton className="h-7 w-20" />} hint="Inside the holding period" />
        <Stat icon="check" label="Available" value={t ? formatMoney(t.available_cents) : <Skeleton className="h-7 w-20" />} hint={t && t.available_cents < 0 ? 'Negative: a refund after payout will be deducted' : 'Paid in the next payout run'} />
        <Stat icon="refresh" label="Processing" value={t ? formatMoney(t.scheduled_cents) : <Skeleton className="h-7 w-20" />} hint="In a payout being sent" />
        <Stat icon="wallet" label="Paid to date" value={t ? formatMoney(t.paid_cents) : <Skeleton className="h-7 w-20" />} />
      </section>

      <section aria-labelledby="method-title" className="card space-y-5 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="method-title" className="h2">Payout method</h2>
          <StatusBadge status={method === 'stripe_connect' ? (affiliate?.stripe_payouts_enabled ? 'active' : 'pending') : method} />
        </div>
        <div className="grid gap-5 lg:grid-cols-2">
          <div className="rounded-xl border border-line p-4">
            <h3 className="font-semibold text-white">Bank deposit via Stripe</h3>
            <p className="mt-1 text-sm text-mist">Stripe verifies your identity and deposits payouts into your bank account. Nexus Luma never sees your bank details.</p>
            {method === 'stripe_connect' && affiliate?.stripe_payouts_enabled ? (
              <div className="mt-3 flex flex-wrap gap-2">
                <span className="text-sm text-emerald-300">Connected and enabled.</span>
                <button className="btn-secondary btn-sm" disabled={busy === 'dash'} onClick={() => void openDashboard()}>Open my Stripe dashboard</button>
              </div>
            ) : (
              <>
              {!affiliate?.stripe_connect_account_id && (
                <div className="mt-3"><Field label="Country of your bank account" htmlFor="pc">
                  <select id="pc" className="input" value={country} onChange={(e) => setCountry(e.target.value)}>
                    {PAYOUT_COUNTRIES.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
                  </select>
                </Field></div>
              )}
              <button className="btn-primary mt-3" disabled={busy !== null || affiliate?.status !== 'active'} aria-busy={busy === 'connect'} onClick={() => void startConnect()}>
                {busy === 'connect' ? 'Opening Stripe…' : affiliate?.stripe_connect_account_id ? 'Continue Stripe setup' : 'Set up Stripe payouts'}
              </button>
              {!affiliate?.stripe_connect_account_id && <p className="mt-2 text-xs text-mist">Not listed? Use PayPal / manual payment instead.</p>}
              </>
            )}
          </div>
          <form className="rounded-xl border border-line p-4" onSubmit={(e) => void saveManual(e)}>
            <h3 className="font-semibold text-white">PayPal / manual payment</h3>
            <p className="mt-1 text-sm text-mist">We send your payout to this email (for example your PayPal account) and record the payment reference.</p>
            <Field label="Payout email" htmlFor="pe"><input id="pe" type="email" className="input" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required /></Field>
            <button className="btn-secondary mt-3" disabled={busy !== null || affiliate?.status !== 'active'} aria-busy={busy === 'manual'}>{method === 'manual' ? 'Update payout email' : 'Use this method'}</button>
          </form>
        </div>
        <p className="text-xs text-mist">Payouts are not instant: Stripe deposits typically arrive in 2–7 business days after a payout is sent; manual payments depend on the provider.</p>
      </section>

      <section aria-labelledby="history-title">
        <h2 id="history-title" className="h2 mb-3">Payout history</h2>
        {!payouts ? <Skeleton className="h-32 w-full" /> : payouts.length === 0 ? (
          <EmptyState icon="wallet" title="No payouts yet">Your first payout is sent after your approved balance reaches the payout minimum.</EmptyState>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th scope="col">Created</th><th scope="col">Amount</th><th scope="col">Method</th><th scope="col">Status</th><th scope="col">Reference</th><th scope="col">Paid</th></tr></thead>
              <tbody className="divide-y divide-line">
                {payouts.map((p) => (
                  <tr key={p.id}>
                    <td className="whitespace-nowrap text-mist">{formatDate(p.created_at)}</td>
                    <td className="font-semibold">{formatMoney(p.amount_cents, p.currency)}</td>
                    <td>{p.method === 'stripe_connect' ? 'Stripe' : 'Manual'}</td>
                    <td>
                      <StatusBadge status={p.status === 'processing' ? 'processing' : p.status} />
                      <span className="block text-xs text-mist">
                        {p.status === 'processing' ? 'Transfer initiated'
                          : p.status === 'paid' && p.method === 'stripe_connect' ? (p.bank_paid_at ? `Deposited to your bank ${formatDate(p.bank_paid_at)}` : 'Transferred to your Stripe account — bank deposit pending')
                          : p.status === 'paid' ? 'Paid to your payout email'
                          : p.status === 'failed' ? 'Balance returned; retried automatically' : p.failure_reason ?? ''}
                      </span>
                    </td>
                    <td className="font-mono text-xs">{p.stripe_transfer_id ?? p.external_reference ?? '—'}</td>
                    <td className="whitespace-nowrap text-mist">{formatDate(p.paid_at)}</td>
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
