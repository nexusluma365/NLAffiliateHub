import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../../components/icons';
import { Alert, CopyButton, EmptyState, PageHeader, Skeleton, StatusBadge } from '../../components/ui';
import { api } from '../../lib/api';
import { formatMoney } from '../../lib/format';
import { supabase } from '../../lib/supabase';
import type { ProductRow } from '../../lib/types';

type Row = Pick<ProductRow, 'id' | 'name' | 'slug' | 'status' | 'price_cents' | 'currency' | 'sales_page_url' | 'thank_you_page_url' | 'is_sample'>;
interface Check { key: string; ok: boolean; message: string }

const LABELS: Record<string, string> = {
  required_fields: 'Product details', license: 'Licensing', checkout: 'Checkout', tracking: 'Affiliate tracking',
  thank_you_page: 'Thank-you page', deliverables: 'Product files', not_sample: 'Real product',
};

/**
 * Sales Pages: one place to see which sales page, payment link and thank-you page each product uses, open them,
 * test checkout, and run the server's publish checks (checkout price, tracking, delivery). Content and URLs
 * are edited in the product editor's "Sales Page & Checkout" step, so custom sales page designs are untouched.
 */
export default function AdminSalesPages() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checks, setChecks] = useState<Record<string, Check[] | 'loading' | { error: string }>>({});
  const origin = window.location.origin;

  useEffect(() => {
    supabase.from('products').select('id, name, slug, status, price_cents, currency, sales_page_url, thank_you_page_url, is_sample')
      .neq('status', 'archived').order('updated_at', { ascending: false })
      .then(({ data, error: e }) => {
        if (e) setError('Products could not be loaded.');
        setRows((data as Row[]) ?? []);
      });
  }, []);

  const verify = async (id: string) => {
    setChecks((c) => ({ ...c, [id]: 'loading' }));
    try {
      const r = await api<{ checks: Check[] }>('/api/admin/publish', { body: { productId: id, dryRun: true } });
      setChecks((c) => ({ ...c, [id]: r.checks }));
    } catch (e) {
      setChecks((c) => ({ ...c, [id]: { error: (e as Error).message } }));
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader title="Sales Pages"
        description="Each product sells through its own sales page. Customers press Buy Now, which opens the product's payment link and then Stripe Checkout. Affiliate links (/go/…) land on the sales page and keep the referral through checkout." />
      {error && <Alert kind="error">{error}</Alert>}
      {!rows ? <Skeleton className="h-48 w-full" /> : rows.length === 0 ? (
        <EmptyState icon="box" title="No products yet" action={<Link className="btn-primary" to="/admin/products/new">Add product</Link>}>
          Create a product first. Its hosted sales page is ready immediately, or you can connect your own page.
        </EmptyState>
      ) : (
        <ul className="space-y-4">
          {rows.map((p) => {
            const sales = p.sales_page_url || `${origin}/offer/${p.slug}`;
            const pay = `${origin}/pay/${p.slug}`;
            const c = checks[p.id];
            return (
              <li key={p.id} className="card space-y-4 p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="font-display text-lg font-semibold text-white">{p.name}</h2>
                    <p className="text-sm text-mist">{formatMoney(p.price_cents, p.currency)} · {p.sales_page_url && !p.sales_page_url.startsWith(`${origin}/offer/`) ? 'Your own sales page' : 'Hosted sales page'}</p>
                  </div>
                  <StatusBadge status={p.status} />
                </div>
                <dl className="grid gap-3 text-sm md:grid-cols-3">
                  <div className="min-w-0"><dt className="text-xs font-semibold uppercase tracking-wider text-mist">Sales page</dt><dd className="truncate font-mono text-xs text-sky" title={sales}>{sales}</dd></div>
                  <div className="min-w-0"><dt className="text-xs font-semibold uppercase tracking-wider text-mist">Payment link (Buy Now)</dt><dd className="truncate font-mono text-xs text-sky" title={pay}>{pay}</dd></div>
                  <div className="min-w-0"><dt className="text-xs font-semibold uppercase tracking-wider text-mist">Thank-you page</dt><dd className="truncate font-mono text-xs text-sky" title={p.thank_you_page_url ?? ''}>{p.thank_you_page_url || 'Hosted download page'}</dd></div>
                </dl>
                <div className="flex flex-wrap gap-2">
                  <a className="btn-secondary btn-sm" href={sales} target="_blank" rel="noopener noreferrer">Preview sales page <Icon name="external" className="h-4 w-4" /></a>
                  <CopyButton text={pay} label="Copy payment link" copiedLabel="Copied" className="btn-secondary btn-sm" toastText="Payment link copied" />
                  {p.status === 'published' && <a className="btn-secondary btn-sm" href={pay} target="_blank" rel="noopener noreferrer" title="Opens Stripe Checkout for this product. Use a test card while Stripe is in test mode.">Test checkout <Icon name="external" className="h-4 w-4" /></a>}
                  <button type="button" className="btn-secondary btn-sm" disabled={c === 'loading'} onClick={() => void verify(p.id)}>{c === 'loading' ? 'Checking…' : 'Verify setup'}</button>
                  <Link className="btn-primary btn-sm" to={`/admin/products/${p.id}/edit?step=4`}>Edit sales page settings</Link>
                </div>
                {c && c !== 'loading' && ('error' in c ? <Alert kind="error">{c.error}</Alert> : (
                  <ul className="grid gap-1.5 rounded-xl border border-line p-3 text-sm sm:grid-cols-2" aria-label={`Setup checks for ${p.name}`}>
                    {c.map((k) => (
                      <li key={k.key} className="flex items-start gap-2">
                        <Icon name={k.ok ? 'check' : 'x'} className={`mt-0.5 h-4 w-4 shrink-0 ${k.ok ? 'text-emerald-400' : 'text-red-400'}`} />
                        <span><span className="font-medium text-white">{LABELS[k.key] ?? k.key}:</span> <span className="text-mist">{k.message}</span></span>
                      </li>
                    ))}
                  </ul>
                ))}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
