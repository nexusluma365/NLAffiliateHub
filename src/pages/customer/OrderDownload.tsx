import { useEffect, useState } from 'react';
import { Icon } from '../../components/icons';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useSeo } from '../../lib/seo';
import { Alert, Spinner } from '../../components/ui';
import { api, ApiError } from '../../lib/api';
import { formatBytes, formatDate } from '../../lib/format';

interface Info { productName: string; productImageUrl?: string | null; files: { id: string; fileName: string; size: number }[]; downloadsUsed: number; maxDownloads: number | null; expiresAt: string | null }
type Credentials = { token?: string; sessionId?: string; accessToken?: string };

const SUPPORT = import.meta.env.VITE_SUPPORT_EMAIL as string | undefined;

/** Files of one purchase with short-lived signed download buttons. Used by the email link and the thank-you page. */
export function DownloadPanel({ orderId, credentials }: { orderId?: string; credentials: Credentials }) {
  const [info, setInfo] = useState<Info | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    api<Info>('/api/download', { body: { ...(orderId ? { orderId } : {}), ...credentials } })
      .then((r) => setInfo({ ...r, files: r.files ?? [] }))
      .catch((e: ApiError) => setError(e.status === 404 ? 'This download link is invalid or has been replaced by a newer one.' : e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId, credentials.token, credentials.sessionId, credentials.accessToken]);

  const download = async (assetId: string) => {
    setBusy(assetId);
    setError(null);
    try {
      const { url } = await api<{ url: string }>('/api/download', { body: { ...(orderId ? { orderId } : {}), ...credentials, assetId } });
      window.location.assign(url); // short-lived signed URL
      setInfo((i) => (i ? { ...i, downloadsUsed: i.downloadsUsed + 1 } : i));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  if (error) {
    return (
      <Alert kind="error">
        {error} <Link className="font-semibold underline" to="/order/recover">Email me a new link</Link>
        {SUPPORT ? <> or contact <a className="underline" href={`mailto:${SUPPORT}`}>{SUPPORT}</a></> : null}.
      </Alert>
    );
  }
  if (!info) return <Spinner label="Loading your files…" />;
  return (
    <div className="space-y-3">
      <div className="card flex items-center gap-4 p-4">
        {info.productImageUrl
          ? <img src={info.productImageUrl} alt="" className="h-20 w-20 shrink-0 rounded-xl object-cover sm:h-24 sm:w-24" />
          : <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-xl bg-accent/15 text-glow sm:h-24 sm:w-24" aria-hidden><Icon name="box" className="h-8 w-8" /></div>}
        <h2 className="font-display text-xl font-semibold leading-snug text-white">{info.productName}</h2>
      </div>
      {info.files.length === 0 ? (
        <Alert kind="warning">Your files are being prepared. Please try again shortly or contact support.</Alert>
      ) : (
        <ul className="card divide-y divide-line p-0">
          {info.files.map((f) => (
            <li key={f.id} className="flex items-center justify-between gap-3 p-3">
              <span className="min-w-0 truncate text-sm">{f.fileName} <span className="text-mist/70">({formatBytes(f.size)})</span></span>
              <button className="btn-primary shrink-0" disabled={busy === f.id} aria-busy={busy === f.id} onClick={() => void download(f.id)}>{busy === f.id ? 'Preparing…' : 'Download Product'}</button>
            </li>
          ))}
        </ul>
      )}
      <p className="muted">
        Downloads used: {info.downloadsUsed}{info.maxDownloads ? ` of ${info.maxDownloads}` : ''}.{' '}
        {info.expiresAt ? `Access ends ${formatDate(info.expiresAt)}.` : ''} Each download link works for a few minutes — if a download fails or stalls, press the button again for a fresh link.
      </p>
    </div>
  );
}

export default function OrderDownload() {
  useSeo({ title: 'Your download', noindex: true });
  const { id = '' } = useParams();
  const [params, setParams] = useSearchParams();
  // Keep the token in memory and strip it from the address bar / history.
  const [token] = useState(() => params.get('token') ?? undefined);
  useEffect(() => {
    if (params.get('token')) setParams({}, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="mx-auto max-w-xl space-y-5 py-6">
      <h1 className="display text-3xl sm:text-4xl">Your download</h1>
      {token ? <DownloadPanel orderId={id} credentials={{ token }} /> : (
        <Alert kind="info">Open the download link from your purchase email, or <Link className="font-semibold underline" to="/order/recover">have a new link emailed to you</Link>.</Alert>
      )}
    </div>
  );
}

/** /access?t=<token> — secure download page reached from a product's thank-you page after a verified payment. */
export function AccessDownload() {
  useSeo({ title: 'Your download', noindex: true });
  const [params, setParams] = useSearchParams();
  const [token] = useState(() => {
    const t = params.get('t');
    try {
      if (t) sessionStorage.setItem('nexusluma_access', t);
      return t ?? sessionStorage.getItem('nexusluma_access') ?? undefined;
    } catch {
      return t ?? undefined;
    }
  });
  useEffect(() => {
    if (params.get('t')) setParams({}, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className="mx-auto max-w-xl space-y-5 py-6">
      <h1 className="display text-3xl sm:text-4xl">Your download</h1>
      {token ? <DownloadPanel credentials={{ accessToken: token }} /> : (
        <Alert kind="info">This secure link has expired. Use the link in your purchase email, or <Link className="font-semibold underline" to="/order/recover">have a new link emailed to you</Link>.</Alert>
      )}
    </div>
  );
}
