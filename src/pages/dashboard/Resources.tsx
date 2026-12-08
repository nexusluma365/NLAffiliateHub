import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { PageHeader, Spinner } from '../../components/ui';
import { formatBytes } from '../../lib/format';
import { supabase } from '../../lib/supabase';
import type { AssetRow } from '../../lib/types';

export default function Resources() {
  const [assets, setAssets] = useState<(AssetRow & { products: { name: string } | null })[] | null>(null);
  useEffect(() => {
    (async () => {
      const { data: mine } = await supabase.from('affiliate_products').select('product_id');
      const ids = (mine ?? []).map((m) => m.product_id as string);
      if (!ids.length) return setAssets([]);
      const { data } = await supabase.from('product_assets').select('*, products(name)').in('product_id', ids).in('asset_type', ['promo_image', 'marketing_resource']).order('created_at', { ascending: false });
      setAssets((data as never) ?? []);
    })();
  }, []);
  const base = import.meta.env.VITE_R2_PUBLIC_BASE_URL?.replace(/\/$/, '');
  return (
    <div className="space-y-6">
      <PageHeader title="Resources" />
      <section className="card space-y-2 text-sm">
        <h2 className="h2">Promotion guidelines</h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>Always disclose that you may earn a commission (e.g., “I earn a commission if you buy through my link”).</li>
          <li>Only use the approved marketing claims listed on each product’s promotion page.</li>
          <li>Don’t bid on Nexus Luma brand terms, use spam, or buy through your own link.</li>
          <li>See the full <Link className="underline" to="/affiliate-agreement">Affiliate Agreement</Link>.</li>
        </ul>
      </section>
      <section>
        <h2 className="h2 mb-3">Marketing assets for your products</h2>
        {!assets ? <Spinner /> : assets.length === 0 ? <p className="muted">Select products to see their marketing assets.</p> : (
          <ul className="divide-y divide-line rounded-lg border border-line">
            {assets.map((a) => (
              <li key={a.id} className="flex items-center justify-between gap-2 p-3 text-sm">
                <span>{a.products?.name} — {a.file_name} <span className="text-mist/70">({formatBytes(a.file_size)})</span></span>
                {base && <a className="btn-secondary" href={`${base}/${a.storage_key.split('/').map(encodeURIComponent).join('/')}`} target="_blank" rel="noopener noreferrer">Open</a>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
