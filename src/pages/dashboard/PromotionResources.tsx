import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Spinner } from '../../components/ui';
import { formatBytes } from '../../lib/format';
import { supabase } from '../../lib/supabase';
import type { AssetRow } from '../../lib/types';

/** Promotion rules every affiliate must follow (shown on My Products). */
export function PromotionGuidelines() {
  return (
    <section aria-labelledby="guidelines-title" className="card space-y-2 text-sm">
      <h2 id="guidelines-title" className="h2">Promotion guidelines</h2>
      <ul className="list-disc space-y-1 pl-5 text-mist">
        <li>Always disclose that you may earn a commission (for example, “I earn a commission if you buy through my link”).</li>
        <li>Only use the approved marketing claims listed on each product’s details page.</li>
        <li>Don’t bid on Nexus Luma brand terms, send spam, or buy through your own link.</li>
        <li>Read the full <Link className="text-white underline" to="/affiliate-agreement">Affiliate Agreement</Link>.</li>
      </ul>
    </section>
  );
}

/** Promo images and marketing files for the products the affiliate currently promotes. */
export function MarketingAssets() {
  const [assets, setAssets] = useState<(AssetRow & { products: { name: string } | null })[] | null>(null);
  useEffect(() => {
    let live = true;
    (async () => {
      const { data: mine } = await supabase.from('affiliate_products').select('product_id').eq('enrollment_status', 'active');
      const ids = (mine ?? []).map((m) => m.product_id as string);
      if (!ids.length) return live && setAssets([]);
      const { data } = await supabase.from('product_assets').select('*, products(name)').in('product_id', ids)
        .in('asset_type', ['promo_image', 'marketing_resource']).order('created_at', { ascending: false });
      if (live) setAssets((data as never) ?? []);
    })();
    return () => { live = false; };
  }, []);
  const base = import.meta.env.VITE_R2_PUBLIC_BASE_URL?.replace(/\/$/, '');
  if (assets && assets.length === 0) return null;
  return (
    <section aria-labelledby="assets-title">
      <h2 id="assets-title" className="h2 mb-3">Marketing files</h2>
      {!assets ? <Spinner /> : (
        <ul className="card divide-y divide-line p-0">
          {assets.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 p-4 text-sm">
              <span className="min-w-0 break-words">{a.products?.name} · {a.file_name} <span className="text-mist">({formatBytes(a.file_size)})</span></span>
              {base && <a className="btn-secondary btn-sm" href={`${base}/${a.storage_key.split('/').map(encodeURIComponent).join('/')}`} target="_blank" rel="noopener noreferrer">Open</a>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
