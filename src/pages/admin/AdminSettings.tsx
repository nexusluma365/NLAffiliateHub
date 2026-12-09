import { useEffect, useState } from 'react';
import { DEFAULT_FAQ, DEFAULT_PROGRAM, mergeFaq, mergeProgram, type FaqItem, type ProgramCopy } from '../../../shared/siteContent';
import { invalidateSiteContent } from '../../lib/siteContent';
import { Alert, Badge, PageHeader, StatusBadge } from '../../components/ui';
import { formatDate, formatMoney, parseMoneyToCents } from '../../lib/format';
import type { ProgramSettings } from '../../lib/types';
import { normaliseDomain } from '../../../shared/urls';
import { supabase } from '../../lib/supabase';

interface Setting { key: string; value: unknown; updated_at: string }
interface WebhookRow { id: string; provider: string; event_type: string; processing_status: string; attempts: number; last_error: string | null; received_at: string }

export default function AdminSettings() {
  const [settings, setSettings] = useState<Setting[]>([]);
  const [events, setEvents] = useState<WebhookRow[]>([]);
  const [key, setKey] = useState('');
  const [value, setValue] = useState('');
  const [msg, setMsg] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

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
    ['Stripe (browser key, optional)', Boolean(env.VITE_STRIPE_PUBLISHABLE_KEY), 'VITE_STRIPE_PUBLISHABLE_KEY'],
    ['Public asset base URL', Boolean(env.VITE_R2_PUBLIC_BASE_URL), 'VITE_R2_PUBLIC_BASE_URL'],
  ];
  const lastStripe = events.find((e) => e.provider === 'stripe');

  return (
    <div className="max-w-4xl space-y-8">
      <PageHeader eyebrow="Administration" title="Settings" description="Integration health, public site copy and program policies." />
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      <section className="card space-y-2">
        <h2 className="h2">Integration status</h2>
        <ul className="space-y-1 text-sm">
          {checks.map(([name, ok, hint]) => <li key={name} className="flex flex-wrap items-center gap-2"><Badge tone={ok === null ? 'slate' : ok ? 'green' : 'red'}>{ok === null ? 'checking' : ok ? 'ok' : 'missing'}</Badge>{name}<span className="break-all text-xs text-mist">({hint})</span></li>)}
          <li className="flex flex-wrap items-center gap-2"><Badge tone={lastStripe ? 'green' : 'amber'}>{lastStripe ? 'receiving' : 'no events yet'}</Badge>Stripe webhooks <span className="text-xs text-mist">last: {formatDate(lastStripe?.received_at)}</span></li>
        </ul>
        <p className="muted">Secret keys (Stripe, R2, Supabase service role, Resend) live only in server environment variables and are never shown here. Full checks: Admin → Integrations.</p>
      </section>

      <ProgramSettingsEditor />
      <ApprovedDomains />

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

/** Hosts allowed to serve external sales pages and thank-you pages. Redirects never go anywhere else. */
function ApprovedDomains() {
  const [rows, setRows] = useState<{ domain: string; note: string | null; created_at: string }[] | null>(null);
  const [input, setInput] = useState('');
  const [msg, setMsg] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const load = async () => {
    const { data } = await supabase.from('approved_domains').select('domain, note, created_at').order('domain');
    setRows(data ?? []);
  };
  useEffect(() => void load(), []);
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    const domain = normaliseDomain(input);
    if (!domain) return setMsg({ kind: 'error', text: 'Enter a domain like smartcreditmethod.com (https only).' });
    const { error } = await supabase.from('approved_domains').insert({ domain });
    setMsg(error ? { kind: 'error', text: error.code === '23505' ? `${domain} is already approved.` : error.message } : { kind: 'success', text: `${domain} approved. Add www.${domain.replace(/^www\./, '')} too if your site uses it.` });
    setInput('');
    await load();
  };
  const remove = async (domain: string) => {
    if (!confirm(`Remove ${domain}? Products whose sales or thank-you pages use it fall back to the hosted pages.`)) return;
    await supabase.from('approved_domains').delete().eq('domain', domain);
    await load();
  };
  return (
    <section className="card space-y-4" aria-labelledby="ad-title">
      <div>
        <h2 id="ad-title" className="h2">Approved domains</h2>
        <p className="muted mt-1">Websites allowed to host your products' sales pages and thank-you pages (exact hostnames, https only). Affiliate links and post-payment redirects only go to this site or these domains.</p>
      </div>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      <form className="flex flex-wrap gap-2" onSubmit={(e) => void add(e)}>
        <input className="input flex-1" placeholder="smartcreditmethod.com" aria-label="Domain to approve" value={input} onChange={(e) => setInput(e.target.value)} />
        <button className="btn-primary">Approve domain</button>
      </form>
      {!rows ? null : rows.length === 0 ? <p className="text-sm text-mist">No external domains yet — products use the hosted pages on this site.</p> : (
        <ul className="divide-y divide-line rounded-xl border border-line">
          {rows.map((r) => <li key={r.domain} className="flex items-center justify-between gap-2 px-4 py-2.5 text-sm"><span className="font-mono">{r.domain}</span><button className="text-red-300 underline" onClick={() => void remove(r.domain)}>Remove</button></li>)}
        </ul>
      )}
    </section>
  );
}

/** Affiliate program rules enforced by the database: attribution window, holding period, product limit, payout minimum. */
function ProgramSettingsEditor() {
  const [s, setS] = useState<ProgramSettings | null>(null);
  const [minimum, setMinimum] = useState('');
  const [msg, setMsg] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    supabase.from('program_settings').select('*').maybeSingle().then(({ data }) => {
      setS(data as ProgramSettings);
      if (data) setMinimum(((data as ProgramSettings).payout_minimum_cents / 100).toFixed(2));
    });
  }, []);
  if (!s) return null;
  const num = (k: keyof ProgramSettings, label: string, hint: string, min: number, max: number) => (
    <div>
      <label className="label" htmlFor={`ps-${k}`}>{label}</label>
      <input id={`ps-${k}`} type="number" min={min} max={max} className="input" value={s[k] as number} onChange={(e) => setS({ ...s, [k]: Number(e.target.value) })} />
      <p className="mt-1 text-xs text-mist">{hint}</p>
    </div>
  );
  const save = async () => {
    const cents = parseMoneyToCents(minimum);
    if (cents === null) return setMsg({ kind: 'error', text: 'Enter the payout minimum as an amount, e.g. 25.00' });
    setBusy(true);
    const { error } = await supabase.from('program_settings').update({
      attribution_window_days: s.attribution_window_days, commission_hold_days: s.commission_hold_days,
      max_products_per_affiliate: s.max_products_per_affiliate, payout_minimum_cents: cents, require_commission_review: s.require_commission_review, auto_payouts: s.auto_payouts,
    }).eq('id', true);
    setBusy(false);
    setMsg(error ? { kind: 'error', text: error.message } : { kind: 'success', text: 'Program settings saved. They apply to new clicks, commissions and payouts; existing commissions keep their terms.' });
  };
  return (
    <section className="card space-y-4" aria-labelledby="ps-title">
      <div>
        <h2 id="ps-title" className="h2">Affiliate program rules</h2>
        <p className="muted mt-1">Enforced by the database. Keep them consistent with your Affiliate Agreement and refund policy.</p>
      </div>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      <div className="grid gap-4 md:grid-cols-2">
        {num('attribution_window_days', 'Attribution window (days)', 'How long after a click a purchase is credited (last eligible click wins).', 1, 365)}
        {num('commission_hold_days', 'Commission holding period (days)', 'Commissions stay pending this long to cover refunds and disputes.', 0, 365)}
        {num('max_products_per_affiliate', 'Products per affiliate', 'Maximum products an affiliate can promote at the same time.', 1, 20)}
        <div>
          <label className="label" htmlFor="ps-min">Payout minimum (USD)</label>
          <input id="ps-min" className="input" inputMode="decimal" value={minimum} onChange={(e) => setMinimum(e.target.value)} />
          <p className="mt-1 text-xs text-mist">Balances below this roll over to the next payout. Currently {formatMoney(s.payout_minimum_cents)}.</p>
        </div>
      </div>
      <label className="flex items-start gap-3 text-sm">
        <input type="checkbox" className="mt-1 h-4 w-4" checked={s.require_commission_review} onChange={(e) => setS({ ...s, require_commission_review: e.target.checked })} />
        <span><span className="block font-medium text-white">Require manual review</span><span className="text-mist">Commissions stay pending after the holding period until you approve them in Admin → Commissions.</span></span>
      </label>
      <label className="flex items-start gap-3 text-sm">
        <input type="checkbox" className="mt-1 h-4 w-4" checked={s.auto_payouts} onChange={(e) => setS({ ...s, auto_payouts: e.target.checked })} />
        <span><span className="block font-medium text-white">Automatic Stripe payouts</span><span className="text-mist">Every hour, approved balances at or above the minimum are transferred to affiliates' Stripe accounts — only when your available Stripe balance covers them. Manual (PayPal) payouts always need you to run them.</span></span>
      </label>
      <button className="btn-primary" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save program rules'}</button>
    </section>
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
