import { useEffect, useState } from 'react';
import { DEFAULT_FAQ, DEFAULT_PROGRAM, mergeFaq, mergeProgram, type FaqItem, type ProgramCopy } from '../../../shared/siteContent';
import { invalidateSiteContent } from '../../lib/siteContent';
import { Alert, Badge, PageHeader, StatusBadge } from '../../components/ui';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { supabase } from '../../lib/supabase';

interface Setting { key: string; value: unknown; updated_at: string }
interface WebhookRow { id: string; provider: string; event_type: string; processing_status: string; attempts: number; last_error: string | null; received_at: string }

export default function AdminSettings() {
  const [settings, setSettings] = useState<Setting[]>([]);
  const [events, setEvents] = useState<WebhookRow[]>([]);
  const [key, setKey] = useState('');
  const [value, setValue] = useState('');
  const [msg, setMsg] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [rewardfulOk, setRewardfulOk] = useState<boolean | null>(null);

  const load = async () => {
    const [{ data: s }, { data: e }] = await Promise.all([
      supabase.from('platform_settings').select('*').order('key'),
      supabase.from('webhook_events').select('*').order('received_at', { ascending: false }).limit(50),
    ]);
    setSettings((s as Setting[]) ?? []);
    setEvents((e as WebhookRow[]) ?? []);
  };
  useEffect(() => {
    void load();
    api('/api/admin/rewardful/campaigns').then(() => setRewardfulOk(true)).catch(() => setRewardfulOk(false));
  }, []);

  const save = async () => {
    let parsed: unknown;
    try { parsed = JSON.parse(value); } catch { return setMsg({ kind: 'error', text: 'Value must be valid JSON (e.g. "text", 30, true, {"a":1}).' }); }
    if (!/^[a-z0-9_.]{2,64}$/.test(key)) return setMsg({ kind: 'error', text: 'Key: lowercase letters, numbers, dot, underscore.' });
    const { error } = await supabase.from('platform_settings').upsert({ key, value: parsed, updated_at: new Date().toISOString() });
    setMsg(error ? { kind: 'error', text: error.message } : { kind: 'success', text: 'Saved.' });
    setKey(''); setValue('');
    await load();
  };

  const env = import.meta.env;
  const checks: [string, boolean | null, string][] = [
    ['Supabase (browser)', Boolean(env.VITE_SUPABASE_URL && env.VITE_SUPABASE_ANON_KEY), 'VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY'],
    ['Rewardful tracking script', Boolean(env.VITE_REWARDFUL_API_KEY), 'VITE_REWARDFUL_API_KEY'],
    ['Rewardful API (server)', rewardfulOk, 'REWARDFUL_API_SECRET — verified by listing campaigns'],
    ['Stripe (browser key, optional)', Boolean(env.VITE_STRIPE_PUBLISHABLE_KEY), 'VITE_STRIPE_PUBLISHABLE_KEY'],
    ['Public asset base URL', Boolean(env.VITE_R2_PUBLIC_BASE_URL), 'VITE_R2_PUBLIC_BASE_URL'],
  ];
  const lastStripe = events.find((e) => e.provider === 'stripe');
  const lastRewardful = events.find((e) => e.provider === 'rewardful');

  return (
    <div className="max-w-4xl space-y-8">
      <PageHeader eyebrow="Administration" title="Settings" description="Integration health, public site copy and program policies." />
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      <section className="card space-y-2">
        <h2 className="h2">Integration status</h2>
        <ul className="space-y-1 text-sm">
          {checks.map(([name, ok, hint]) => <li key={name} className="flex flex-wrap items-center gap-2"><Badge tone={ok === null ? 'slate' : ok ? 'green' : 'red'}>{ok === null ? 'checking' : ok ? 'ok' : 'missing'}</Badge>{name}<span className="break-all text-xs text-mist">({hint})</span></li>)}
          <li className="flex flex-wrap items-center gap-2"><Badge tone={lastStripe ? 'green' : 'amber'}>{lastStripe ? 'receiving' : 'no events yet'}</Badge>Stripe webhooks <span className="text-xs text-mist">last: {formatDate(lastStripe?.received_at)}</span></li>
          <li className="flex flex-wrap items-center gap-2"><Badge tone={lastRewardful ? 'green' : 'amber'}>{lastRewardful ? 'receiving' : 'no events yet'}</Badge>Rewardful webhooks <span className="text-xs text-mist">last: {formatDate(lastRewardful?.received_at)}</span></li>
        </ul>
        <p className="muted">Secret keys (Stripe, Rewardful, R2, Supabase service role, Resend) live only in server environment variables and are never shown here.</p>
      </section>

      <SiteContentEditor />

      <section className="card space-y-3">
        <h2 className="h2">Platform settings</h2>
        <div className="table-wrap"><table className="table"><thead><tr><th>Key</th><th>Value</th><th>Updated</th></tr></thead>
          <tbody className="divide-y divide-line">{settings.map((s) => <tr key={s.key}><td className="font-mono text-xs">{s.key}</td><td className="font-mono text-xs">{JSON.stringify(s.value)}</td><td>{formatDate(s.updated_at)}</td></tr>)}</tbody></table></div>
        <div className="flex flex-wrap gap-2">
          <input className="input sm:w-48" placeholder="key" aria-label="Setting key" value={key} onChange={(e) => setKey(e.target.value)} />
          <input className="input flex-1" placeholder='JSON value, e.g. "Support hours 9–5 ET"' aria-label="Setting value" value={value} onChange={(e) => setValue(e.target.value)} />
          <button className="btn-secondary" onClick={() => void save()}>Save setting</button>
        </div>
      </section>

      <section className="card">
        <h2 className="h2 mb-2">Recent webhook events</h2>
        <div className="table-wrap"><table className="table"><thead><tr><th>Received</th><th>Provider</th><th>Type</th><th>Status</th><th>Attempts</th><th>Error</th></tr></thead>
          <tbody className="divide-y divide-line">{events.map((e) => <tr key={e.id}><td>{formatDate(e.received_at)}</td><td>{e.provider}</td><td className="text-xs">{e.event_type}</td><td><StatusBadge status={e.processing_status} /></td><td>{e.attempts}</td><td className="text-xs text-red-300">{e.last_error}</td></tr>)}</tbody></table></div>
      </section>
    </div>
  );
}

/** Edits public.faq and public.program — copy shown on the homepage FAQ, product pages and commissions page. */
function SiteContentEditor() {
  const [faq, setFaq] = useState<FaqItem[]>(DEFAULT_FAQ);
  const [program, setProgram] = useState<ProgramCopy>(DEFAULT_PROGRAM);
  const [msg, setMsg] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    supabase.from('platform_settings').select('key, value').in('key', ['public.faq', 'public.program']).then(({ data }) => {
      const m = new Map((data ?? []).map((r) => [r.key as string, r.value as unknown]));
      setFaq(mergeFaq(m.get('public.faq')));
      setProgram(mergeProgram(m.get('public.program')));
    });
  }, []);
  const save = async () => {
    setBusy(true);
    const now = new Date().toISOString();
    const { error } = await supabase.from('platform_settings').upsert([
      { key: 'public.faq', value: faq, updated_at: now },
      { key: 'public.program', value: program, updated_at: now },
    ]);
    setBusy(false);
    invalidateSiteContent();
    setMsg(error ? { kind: 'error', text: error.message } : { kind: 'success', text: 'Site content saved. Changes are live for new visitors.' });
  };
  return (
    <section className="card space-y-5" aria-labelledby="sc-title">
      <div>
        <h2 id="sc-title" className="h2">Site content & program policies</h2>
        <p className="muted mt-1">Only describe policies you have actually configured (fees, payout schedule, minimums, refund window). Defaults avoid promises that are not set up.</p>
      </div>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      <div className="grid gap-4 md:grid-cols-2">
        <div><label className="label" htmlFor="pc-note">Commission note (product pages, promotion center)</label><textarea id="pc-note" rows={3} className="input" value={program.commission_note} onChange={(e) => setProgram({ ...program, commission_note: e.target.value })} /></div>
        <div><label className="label" htmlFor="pc-payout">Payout note (commissions page)</label><textarea id="pc-payout" rows={3} className="input" value={program.payout_note} onChange={(e) => setProgram({ ...program, payout_note: e.target.value })} /></div>
      </div>
      <details className="rounded-xl border border-line p-4">
        <summary className="cursor-pointer text-sm font-semibold">Homepage FAQ answers ({faq.length})</summary>
        <div className="mt-4 space-y-4">
          {faq.map((f, i) => (
            <div key={i} className="space-y-2">
              <label className="label" htmlFor={`faq-q-${i}`}>Question {i + 1}</label>
              <input id={`faq-q-${i}`} className="input" value={f.q} onChange={(e) => setFaq(faq.map((x, j) => (j === i ? { ...x, q: e.target.value } : x)))} />
              <textarea aria-label={`Answer ${i + 1}`} rows={3} className="input" value={f.a} onChange={(e) => setFaq(faq.map((x, j) => (j === i ? { ...x, a: e.target.value } : x)))} />
            </div>
          ))}
          <button type="button" className="btn-ghost btn-sm" onClick={() => setFaq(DEFAULT_FAQ)}>Reset FAQ to defaults</button>
        </div>
      </details>
      <button className="btn-primary" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save site content'}</button>
    </section>
  );
}
