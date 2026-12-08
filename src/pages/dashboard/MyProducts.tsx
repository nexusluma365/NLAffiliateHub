import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../../components/icons';
import { ProductCover } from '../../components/MarketplaceBrowser';
import { Alert, CardSkeleton, CopyButton, EmptyState, PageHeader, StatusBadge } from '../../components/ui';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { estimateCommissionCents, formatCommission, formatMoney } from '../../lib/format';
import { supabase } from '../../lib/supabase';
import type { Enrollment, ProductRow } from '../../lib/types';

type Row = Enrollment & { products: Pick<ProductRow, 'id' | 'name' | 'slug' | 'image_url' | 'price_cents' | 'currency' | 'commission_type' | 'commission_value' | 'status' | 'sales_page_url'> | null };

function linkStatus(r: Row, affiliateStatus?: string, provisioning?: string): { label: string; tone: string; help: string } {
  if (r.referral_url) return { label: 'active', tone: 'active', help: 'Your tracked link is ready.' };
  if (r.products?.status !== 'published') return { label: 'archived', tone: 'archived', help: 'This product is no longer published.' };
  if (affiliateStatus === 'pending') return { label: 'pending', tone: 'pending', help: 'Your link will be created when your application is approved.' };
  if (r.enrollment_status === 'campaign_conflict') return { label: 'campaign_conflict', tone: 'campaign_conflict', help: 'This product uses a different commission campaign. Contact support to be moved.' };
  if (provisioning === 'failed') return { label: 'failed', tone: 'failed', help: 'Tracking setup failed. Retry below.' };
  return { label: 'paused', tone: 'paused', help: 'Your link is not ready yet.' };
}

export default function MyProducts() {
  const { affiliate, refresh } = useAuth();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [retrying, setRetrying] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    const { data } = await supabase
      .from('affiliate_products')
      .select('*, products(id, name, slug, image_url, price_cents, currency, commission_type, commission_value, status, sales_page_url)')
      .neq('enrollment_status', 'removed')
      .order('created_at', { ascending: false });
    setRows((data as Row[]) ?? []);
  };
  useEffect(() => void load(), []);

  const retry = async (productId: string) => {
    setRetrying(productId);
    setError(null);
    try {
      await api('/api/affiliate/onboard', { body: { productId } });
      await refresh();
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRetrying(null);
    }
  };

  return (
    <div>
      <PageHeader eyebrow="Promotion" title="My Products" description="Every product you promote, with its unique tracked link.">
        <Link className="btn-primary btn-sm" to="/dashboard/marketplace"><Icon name="plus" className="h-4 w-4" />Add products</Link>
      </PageHeader>
      {error && <div className="mb-6"><Alert kind="error">{error}</Alert></div>}
      {!rows ? (
        <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">{Array.from({ length: 3 }).map((_, i) => <CardSkeleton key={i} />)}</div>
      ) : rows.length === 0 ? (
        <EmptyState icon="link" title="No products selected yet" action={<Link className="btn-primary" to="/dashboard/marketplace">Browse the marketplace</Link>}>
          Choose a product from the marketplace and we'll generate your tracked promotional link automatically.
        </EmptyState>
      ) : (
        <ul className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
          {rows.map((r) => {
            const p = r.products;
            const st = linkStatus(r, affiliate?.status, affiliate?.provisioning_status);
            return (
              <li key={r.id} className="card flex min-w-0 flex-col p-4">
                <ProductCover src={p?.image_url ?? null} name={p?.name ?? 'Product'} className="aspect-[16/9]" />
                <div className="mt-4 flex items-start justify-between gap-3">
                  <h2 className="font-display text-lg font-semibold leading-snug">{p?.name ?? 'Unavailable product'}</h2>
                  <StatusBadge status={st.tone} />
                </div>
                {p && (
                  <p className="mt-1 text-sm text-mist">
                    {formatCommission(p.commission_type, p.commission_value, p.currency)} · est. <span className="text-white">{formatMoney(estimateCommissionCents(p.price_cents, p.commission_type, p.commission_value), p.currency)}</span> per sale on {formatMoney(p.price_cents, p.currency)}
                  </p>
                )}
                <div className="mt-4 rounded-xl border border-line bg-night/50 p-3">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-mist">Referral link</p>
                  {r.referral_url ? (
                    <p className="mt-1 truncate font-mono text-xs text-sky" title={r.referral_url}>{r.referral_url}</p>
                  ) : (
                    <p className="mt-1 text-xs text-mist" role="status">{st.help}</p>
                  )}
                </div>
                <div className="mt-4 grid gap-2">
                  {r.referral_url ? (
                    <CopyButton text={r.referral_url} label="Copy My Promo Link" copiedLabel="Link copied" className="btn-primary" toastText="Your tracked link is on the clipboard" />
                  ) : st.label === 'failed' || st.label === 'paused' ? (
                    <button className="btn-primary" disabled={retrying === r.product_id} onClick={() => void retry(r.product_id)}>
                      <Icon name="refresh" className={`h-4 w-4 ${retrying === r.product_id ? 'animate-spin' : ''}`} />{retrying === r.product_id ? 'Retrying…' : 'Retry link setup'}
                    </button>
                  ) : st.label === 'campaign_conflict' ? (
                    <Link className="btn-secondary" to="/contact">Contact support</Link>
                  ) : (
                    <button className="btn-primary" disabled>Copy My Promo Link</button>
                  )}
                  <div className="grid gap-2 sm:grid-cols-2">
                    {p?.sales_page_url ? (
                      <a className="btn-secondary btn-sm" href={p.sales_page_url} target="_blank" rel="noopener noreferrer">View Sales Page<span className="sr-only"> (opens in a new tab)</span></a>
                    ) : <span />}
                    <Link className="btn-secondary btn-sm" to={`/dashboard/product/${r.product_id}#resources`}>Promotional Resources</Link>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <p className="mt-6 text-xs text-mist">“View Sales Page” opens the public page without tracking, so your own visits aren't counted. Always share your copied promo link.</p>
    </div>
  );
}
