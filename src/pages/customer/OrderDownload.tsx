import { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { useSeo } from '../../lib/seo';
import { Alert, Spinner } from '../../components/ui';
import { api, ApiError } from '../../lib/api';
import { formatBytes, formatDate } from '../../lib/format';

interface Info { productName: string; files: { id: string; fileName: string; size: number }[]; downloadsUsed: number; maxDownloads: number | null; expiresAt: string | null }

export default function OrderDownload() {
  useSeo({ title: 'Your download', noindex: true });
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  // Keep the token in memory and strip it from the address bar / history.
  const [token] = useState(() => params.get('token') ?? undefined);
  const [info, setInfo] = useState<Info | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    if (params.get('token')) setParams({}, { replace: true });
    api<Info>('/api/download', { body: { orderId: id, token } })
      .then((r) => setInfo({ ...r, files: r.files ?? [] }))
      .catch((e: ApiError) => setError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, token]);

  const download = async (assetId: string) => {
    setBusy(assetId);
    setError(null);
    try {
      const { url } = await api<{ url: string }>('/api/download', { body: { orderId: id, token, assetId } });
      window.location.assign(url); // short-lived signed URL
      setInfo((i) => (i ? { ...i, downloadsUsed: i.downloadsUsed + 1 } : i));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="mx-auto max-w-xl space-y-5 py-6">
      <h1 className="display text-3xl sm:text-4xl">Your download</h1>
      {error && <Alert kind="error">{error} If you need help, use the contact page with your order email.</Alert>}
      {!info && !error && <Spinner />}
      {info && (
        <>
          <p className="text-white/85">{info.productName}</p>
          <ul className="card divide-y divide-line p-0">
            {info.files.map((f) => (
              <li key={f.id} className="flex items-center justify-between gap-3 p-3">
                <span className="text-sm">{f.fileName} <span className="text-mist/70">({formatBytes(f.size)})</span></span>
                <button className="btn-primary" disabled={busy === f.id} onClick={() => void download(f.id)}>{busy === f.id ? 'Preparing…' : 'Download'}</button>
              </li>
            ))}
          </ul>
          <p className="muted">
            Downloads used: {info.downloadsUsed}{info.maxDownloads ? ` of ${info.maxDownloads}` : ''}.{' '}
            {info.expiresAt ? `Access ends ${formatDate(info.expiresAt)}.` : ''} Each download link expires a few minutes after it is generated — return here for a new one.
          </p>
        </>
      )}
    </div>
  );
}
