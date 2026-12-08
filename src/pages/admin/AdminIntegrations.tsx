import { useCallback, useEffect, useState } from 'react';
import { Icon } from '../../components/icons';
import { Alert, Badge, PageHeader, Skeleton } from '../../components/ui';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/format';

interface CheckState { last_synced_at: string | null; last_status: string | null; last_error: string | null }
interface Provider {
  id: string; name: string; configuration: 'complete' | 'incomplete';
  missing: string[]; invalid: { name: string; reason: string }[]; present: string[]; notes: string[]; steps: string[];
  lastCheck: CheckState | null;
}
interface TestResult { ok: boolean; detail: string; warnings: string[] }

type Shown = 'connected' | 'incomplete' | 'failed' | 'untested';
const LABEL: Record<Shown, string> = { connected: 'Connected', incomplete: 'Configuration incomplete', failed: 'Verification failed', untested: 'Not yet tested' };
const TONE = { connected: 'green', incomplete: 'amber', failed: 'red', untested: 'slate' } as const;

function stateOf(p: Provider, test?: TestResult): Shown {
  if (p.configuration === 'incomplete' && p.missing.length) return 'incomplete';
  if (test) return test.ok ? 'connected' : 'failed';
  if (p.lastCheck?.last_status === 'error') return 'failed';
  if (p.lastCheck?.last_status === 'ok') return p.configuration === 'complete' ? 'connected' : 'incomplete';
  return p.configuration === 'incomplete' ? 'incomplete' : 'untested';
}

/** Integration Setup Center: real status from the server; secrets are never sent to the browser. */
export default function AdminIntegrations() {
  const [providers, setProviders] = useState<Provider[] | null>(null);
  const [jobs, setJobs] = useState<{ rewardfulSync: CheckState | null; healthCheck: CheckState | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tests, setTests] = useState<Record<string, TestResult>>({});
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await api<{ providers: Provider[]; jobs: typeof jobs }>('/api/admin/integrations');
      setProviders(r.providers);
      setJobs(r.jobs);
    } catch (e) {
      setError((e as Error).message);
      setProviders([]);
    }
  }, []);
  useEffect(() => void load(), [load]);

  const test = async (id: string) => {
    setBusy(id);
    try {
      const r = await api<TestResult>('/api/admin/integrations', { body: { provider: id } });
      setTests((t) => ({ ...t, [id]: r }));
      await load();
    } catch (e) {
      setTests((t) => ({ ...t, [id]: { ok: false, detail: (e as Error).message, warnings: [] } }));
    } finally {
      setBusy(null);
    }
  };

  const ready = providers?.filter((p) => stateOf(p, tests[p.id]) === 'connected').length ?? 0;

  return (
    <div className="space-y-8">
      <PageHeader eyebrow="Setup" title="Integrations" description="Connection status for every service the marketplace depends on. Values are configured as Netlify environment variables and never shown here.">
        <button className="btn-secondary btn-sm" onClick={() => void load()}><Icon name="refresh" className="h-4 w-4" />Refresh</button>
      </PageHeader>
      {error && <Alert kind="error">{error}</Alert>}
      {providers && providers.length > 0 && (
        <Alert kind={ready === providers.length ? 'success' : 'info'}>
          {ready} of {providers.length} services verified. Run <strong>Test connection</strong> on each after changing settings. Environment variables are set in Netlify → Site configuration → Environment variables; redeploy after changing any VITE_ variable.
        </Alert>
      )}

      {jobs && (
        <section aria-label="Scheduled jobs" className="grid gap-4 sm:grid-cols-2">
          {([['Rewardful commission sync (hourly)', jobs.rewardfulSync], ['Health check (hourly)', jobs.healthCheck]] as const).map(([label, s]) => (
            <div key={label} className="card p-4">
              <p className="text-sm font-semibold text-white">{label}</p>
              <p className="mt-1 text-sm text-mist">Last successful run: {s?.last_synced_at ? formatDate(s.last_synced_at) : 'never'}{s?.last_status === 'error' ? ' · last attempt failed' : ''}</p>
              {s?.last_error && s.last_status === 'error' && <p className="mt-1 text-xs text-red-300">{s.last_error}</p>}
            </div>
          ))}
        </section>
      )}

      <div className="grid gap-5 lg:grid-cols-2">
        {!providers && Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-64 w-full" />)}
        {providers?.map((p) => {
          const t = tests[p.id];
          const st = stateOf(p, t);
          return (
            <section key={p.id} className="card flex flex-col gap-4 p-5" aria-labelledby={`int-${p.id}`}>
              <div className="flex items-start justify-between gap-3">
                <h2 id={`int-${p.id}`} className="h2">{p.name}</h2>
                <Badge tone={TONE[st]}>{LABEL[st]}</Badge>
              </div>
              <p className="text-sm text-mist">
                Last successful check: {p.lastCheck?.last_synced_at ? formatDate(p.lastCheck.last_synced_at) : 'never'}
                {p.lastCheck?.last_status === 'error' && p.lastCheck.last_error ? <span className="block text-red-300">Last error: {p.lastCheck.last_error}</span> : null}
              </p>
              {p.missing.length > 0 && <Alert kind="warning">Missing: {p.missing.map((m) => <code key={m} className="mr-1 font-mono text-xs">{m}</code>)}</Alert>}
              {p.invalid.map((i) => <Alert key={i.name} kind="warning"><code className="font-mono text-xs">{i.name}</code> {i.reason}</Alert>)}
              {p.notes.map((n) => <p key={n} className="text-xs text-mist">{n}</p>)}
              {t && (
                <Alert kind={t.ok ? 'success' : 'error'}>
                  {t.detail}
                  {t.warnings.map((w) => <span key={w} className="mt-1 block text-xs">⚠ {w}</span>)}
                </Alert>
              )}
              <details className="text-sm">
                <summary className="cursor-pointer font-semibold text-white">Required setup steps</summary>
                <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-mist">{p.steps.map((s) => <li key={s}>{s}</li>)}</ol>
                {p.present.length > 0 && <p className="mt-2 text-xs text-mist">Set: {p.present.join(', ')}</p>}
              </details>
              <div className="mt-auto">
                <button className="btn-secondary btn-sm" disabled={busy === p.id || p.missing.length > 0} onClick={() => void test(p.id)}>
                  <Icon name="plug" className="h-4 w-4" />{busy === p.id ? 'Testing…' : 'Test connection'}
                </button>
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
