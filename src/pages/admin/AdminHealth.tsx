import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../../components/icons';
import { Alert, Badge, EmptyState, PageHeader, Skeleton, Stat, StatusBadge } from '../../components/ui';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { formatDate } from '../../lib/format';
import { supabase } from '../../lib/supabase';

interface AlertRow {
  id: string; dedupe_key: string; severity: 'info' | 'warning' | 'critical'; category: string; title: string; message: string;
  recommended_action: string; product_id: string | null; order_id: string | null; status: 'open' | 'resolved';
  occurrences: number; first_seen_at: string; last_seen_at: string; resolved_at: string | null;
  products: { name: string } | null;
}
const SEV_ORDER = { critical: 0, warning: 1, info: 2 };

/** Operational alerts raised by webhooks, emails, downloads, reconciliation and the hourly health check. */
export default function AdminHealth() {
  const { session } = useAuth();
  const [rows, setRows] = useState<AlertRow[] | null>(null);
  const [status, setStatus] = useState<'open' | 'resolved'>('open');
  const [severity, setSeverity] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  const load = useCallback(async () => {
    let q = supabase.from('system_alerts').select('*, products(name)').eq('status', status).order('last_seen_at', { ascending: false }).limit(500);
    if (severity) q = q.eq('severity', severity);
    const { data, error } = await q;
    if (error) setMsg({ kind: 'error', text: error.message });
    setRows(((data as AlertRow[]) ?? []).sort((a, b) => SEV_ORDER[a.severity] - SEV_ORDER[b.severity]));
  }, [status, severity]);
  useEffect(() => void load(), [load]);

  // Live: alerts raised while this page is open appear immediately.
  useEffect(() => {
    const ch = supabase.channel('admin-alerts').on('postgres_changes', { event: '*', schema: 'public', table: 'system_alerts' }, () => void load()).subscribe();
    return () => void supabase.removeChannel(ch);
  }, [load]);

  const runNow = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await api<{ open: number; resolved: number }>('/api/admin/health', { body: {} });
      setMsg({ kind: 'success', text: `Health check complete: ${r.open} active issue(s), ${r.resolved} resolved.` });
      await load();
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const resolve = async (a: AlertRow) => {
    const { error } = await supabase.from('system_alerts')
      .update({ status: 'resolved', resolved_at: new Date().toISOString(), resolved_by: session?.user.id ?? null }).eq('id', a.id);
    if (error) setMsg({ kind: 'error', text: error.message });
    await load();
  };

  const count = (s: string) => rows?.filter((r) => r.severity === s).length ?? 0;

  return (
    <div className="space-y-8">
      <PageHeader eyebrow="Operations" title="System Health" description="Webhook failures, missing attribution, unreconciled commissions, failed downloads and emails, product configuration and scheduled jobs.">
        <button className="btn-primary btn-sm" disabled={busy} onClick={() => void runNow()}><Icon name="pulse" className="h-4 w-4" />{busy ? 'Checking…' : 'Run check now'}</button>
      </PageHeader>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}

      {status === 'open' && (
        <section aria-label="Open alert counts" className="grid gap-4 sm:grid-cols-3">
          <Stat icon="alert" label="Critical" value={rows ? count('critical') : <Skeleton className="h-7 w-10" />} hint="Act now — sales or fulfilment affected" />
          <Stat icon="info" label="Warnings" value={rows ? count('warning') : <Skeleton className="h-7 w-10" />} hint="Review soon" />
          <Stat icon="check" label="Info" value={rows ? count('info') : <Skeleton className="h-7 w-10" />} />
        </section>
      )}

      <div className="flex flex-wrap items-end gap-2">
        <div><label className="block text-xs text-mist" htmlFor="hs">Status</label>
          <select id="hs" className="input w-36" value={status} onChange={(e) => setStatus(e.target.value as 'open' | 'resolved')}><option value="open">Open</option><option value="resolved">Resolved</option></select></div>
        <div><label className="block text-xs text-mist" htmlFor="hv">Severity</label>
          <select id="hv" className="input w-36" value={severity} onChange={(e) => setSeverity(e.target.value)}><option value="">All</option><option value="critical">Critical</option><option value="warning">Warning</option><option value="info">Info</option></select></div>
      </div>

      {!rows ? <Skeleton className="h-40 w-full" /> : rows.length === 0 ? (
        <EmptyState icon="check" title={status === 'open' ? 'No open issues' : 'No resolved alerts'}>
          {status === 'open' ? 'Everything the monitor checks is healthy. Checks run hourly and whenever a webhook, email or download fails.' : 'Resolved alerts appear here.'}
        </EmptyState>
      ) : (
        <ul className="space-y-3">
          {rows.map((a) => (
            <li key={a.id} className="card p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge status={a.severity} />
                    <Badge tone="slate">{a.category}</Badge>
                    {a.occurrences > 1 && <span className="text-xs text-mist">×{a.occurrences}</span>}
                  </div>
                  <h2 className="mt-2 font-semibold text-white">{a.title}</h2>
                </div>
                {a.status === 'open' && <button className="btn-secondary btn-sm" onClick={() => void resolve(a)}>Mark resolved</button>}
              </div>
              <p className="mt-2 text-sm text-mist">{a.message}</p>
              <p className="mt-2 text-sm"><span className="font-semibold text-white">Recommended action: </span><span className="text-mist">{a.recommended_action}</span></p>
              <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-mist">
                <span>First seen {formatDate(a.first_seen_at)}</span>
                <span>Last seen {formatDate(a.last_seen_at)}</span>
                {a.resolved_at && <span>Resolved {formatDate(a.resolved_at)}</span>}
                {a.product_id && <Link className="underline" to={`/admin/products/${a.product_id}/edit`}>{a.products?.name ?? 'Product'}</Link>}
                {a.order_id && <Link className="underline" to="/admin/orders">Order {a.order_id.slice(0, 8)}…</Link>}
              </p>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-mist">Alerts resolve automatically when the next check finds the condition cleared. Marking one resolved manually re-opens it if the problem is detected again.</p>
    </div>
  );
}
