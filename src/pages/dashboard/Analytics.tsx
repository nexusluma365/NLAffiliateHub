import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Alert, PageHeader, Stat, Unavailable } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { formatDate, formatMoney } from '../../lib/format';
import { supabase } from '../../lib/supabase';
import { sumBy, useCommissions, useRewardfulRefresh } from './hooks';

interface PerfRow { product_id: string; conversions: number; refunded: number }

export default function Analytics() {
  const { affiliate } = useAuth();
  const { rows, syncedAt, reload } = useCommissions();
  const r = useRewardfulRefresh(reload);
  const [perf, setPerf] = useState<(PerfRow & { name: string })[] | null>(null);

  useEffect(() => {
    (async () => {
      const { data } = await supabase.rpc('affiliate_product_performance', {});
      const list = (data as PerfRow[]) ?? [];
      const ids = list.map((p) => p.product_id);
      const { data: names } = ids.length ? await supabase.from('products').select('id, name').in('id', ids) : { data: [] };
      const map = new Map((names as { id: string; name: string }[]).map((n) => [n.id, n.name]));
      setPerf(list.map((p) => ({ ...p, conversions: Number(p.conversions), refunded: Number(p.refunded), name: map.get(p.product_id) ?? 'Unpublished product' })));
    })();
  }, []);

  const link = r.links?.[0];
  return (
    <div>
      <PageHeader title="Analytics">
        <button className="btn-secondary" disabled={r.busy || !affiliate?.rewardful_affiliate_id} onClick={() => void r.refresh()}>{r.busy ? 'Refreshing…' : 'Refresh from Rewardful'}</button>
      </PageHeader>
      {r.error && <Alert kind="error">{r.error}</Alert>}
      <h2 className="h2 mb-3">Link traffic (Rewardful)</h2>
      <div className="grid gap-4 sm:grid-cols-3">
        <Stat label="Visitors" value={link?.visitors ?? <Unavailable>Refresh to load</Unavailable>} />
        <Stat label="Leads" value={link?.leads ?? <Unavailable>Refresh to load</Unavailable>} />
        <Stat label="Conversions" value={link?.conversions ?? <Unavailable>Refresh to load</Unavailable>} />
      </div>
      <p className="muted mt-2">Rewardful reports traffic per affiliate link. Because one link token is used across all your products, visits cannot be split by product.</p>

      <h2 className="h2 mb-3 mt-8">Conversions by product</h2>
      {perf && perf.length === 0 && <p className="muted">No attributed conversions yet.</p>}
      {perf && perf.length > 0 && (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Product</th><th>Conversions</th><th>Refunded</th></tr></thead>
          <tbody className="divide-y divide-line">
            {perf.map((p) => <tr key={p.product_id}><td><Link className="underline" to={`/dashboard/product/${p.product_id}`}>{p.name}</Link></td><td>{p.conversions}</td><td>{p.refunded}</td></tr>)}
          </tbody>
        </table></div>
      )}

      <h2 className="h2 mb-3 mt-8">Commission totals</h2>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {(['pending', 'approved', 'scheduled', 'paid', 'reversed'] as const).map((s) => (
          <Stat key={s} label={s[0].toUpperCase() + s.slice(1)} value={rows ? formatMoney(sumBy(rows, s)) : '…'} />
        ))}
      </div>
      <p className="muted mt-2">Source: Rewardful (cached). Last synchronized: {formatDate(r.refreshedAt ?? syncedAt)}.</p>
    </div>
  );
}
