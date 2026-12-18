import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { parseMoneyToCents, parsePercentToBps } from '../../shared/money';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { formatMoney } from '../lib/format';
import { supabase } from '../lib/supabase';
import type { Category, MarketplaceCard } from '../lib/types';
import { Icon, type IconName } from './icons';
import { ProductMockup } from './ProductMockup';
import { SAMPLE_LISTINGS } from '../lib/sampleListings';
import { formatLabel } from '../../shared/formats';
import { Alert, CardSkeleton, EmptyState, Pagination } from './ui';

const PAGE_SIZE = 24;

export const SORTS = [
  { id: 'featured', label: 'Featured' },
  { id: 'newest', label: 'Newest' },
  { id: 'price_asc', label: 'Price: low to high' },
  { id: 'price_desc', label: 'Price: high to low' },
  { id: 'commission_desc', label: 'Commission per sale' },
] as const;

/** Product cover with a branded gradient fallback when no image has been uploaded. */
export function ProductCover({ src, name, category, className = '' }: { src: string | null; name: string; category?: string; className?: string }) {
  return (
    <div className={`relative overflow-hidden rounded-xl bg-deep ${className}`}>
      {src ? (
        <img src={src} alt={`${name} cover`} className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.04]" loading="lazy" decoding="async" />
      ) : (
        <div className="flex h-full w-full items-end bg-[radial-gradient(circle_at_30%_20%,rgba(105,183,255,0.35),transparent_55%),linear-gradient(135deg,#0F1B33,#050914)] p-4" aria-hidden>
          <span className="font-display text-sm font-semibold uppercase tracking-[0.2em] text-white/70">{category ?? 'Digital product'}</span>
        </div>
      )}
      <div className="pointer-events-none absolute inset-0 rounded-xl ring-1 ring-inset ring-white/10" aria-hidden />
    </div>
  );
}

const FORMAT_ICON: Record<string, IconName> = {
  book: 'book', guide: 'fileText', workbook: 'notebook', checklist: 'clipboard', template: 'layers',
  mini_course: 'mail', video: 'video', audio: 'headphones', prompt_pack: 'sparkle',
};

const SAVED_KEY = 'nl:saved-products';
function useSaved(id: string) {
  const read = () => { try { return (JSON.parse(localStorage.getItem(SAVED_KEY) ?? '[]') as string[]).includes(id); } catch { return false; } };
  const [saved, setSaved] = useState(read);
  const toggle = () => {
    try {
      const list = new Set(JSON.parse(localStorage.getItem(SAVED_KEY) ?? '[]') as string[]);
      if (list.has(id)) list.delete(id); else list.add(id);
      localStorage.setItem(SAVED_KEY, JSON.stringify([...list]));
      setSaved(list.has(id));
    } catch { setSaved((v) => !v); }
  };
  return [saved, toggle] as const;
}

const roundBtn = 'flex h-9 w-9 items-center justify-center rounded-full bg-white/90 text-neutral-900 shadow-sm backdrop-blur transition hover:bg-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white';

export function ProductCard({ p, category, isAffiliate, variant = 'marketplace' }: { p: MarketplaceCard; category?: string; isAffiliate: boolean; variant?: 'marketplace' | 'featured' }) {
  const [saved, toggleSaved] = useSaved(p.id);
  const detail = `/marketplace/${p.slug}`;
  const placeholder = p.id.startsWith('sample-');
  const price = formatMoney(p.price_cents, p.currency);
  const earn = formatMoney(p.estimated_commission_cents, p.currency);
  const promote = p.is_sample ? null : variant === 'featured' ? detail : isAffiliate ? `/dashboard/product/${p.id}` : `/affiliate/signup?product=${p.id}`;
  const promoteLabel = variant === 'featured' ? `View ${p.name}` : `Promote ${p.name}`;
  return (
    <article className="group flex flex-col">
      <div className="relative">
        {placeholder ? (
          <ProductMockup format={p.format} src={p.image_url} name={p.name} />
        ) : (
          <Link to={detail} aria-label={p.name} className="block rounded-[22px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-glow">
            <ProductMockup format={p.format} src={p.image_url} name={p.name} />
          </Link>
        )}
        <span className="pointer-events-none absolute left-3 top-3 z-10 inline-flex items-center gap-1.5 rounded-full bg-white/90 px-3 py-1.5 text-sm font-medium text-neutral-900 shadow-sm backdrop-blur">
          <Icon name={FORMAT_ICON[p.format ?? ''] ?? 'fileText'} className="h-4 w-4 text-neutral-600" />{formatLabel(p.format)}
        </span>
        <div className="absolute right-3 top-3 z-10 flex gap-2">
          <span className="group/tag relative">
            <button type="button" className={roundBtn} aria-label={`Price ${price}, you earn about ${earn} per sale`}>
              <Icon name="tag" className="h-4 w-4" />
            </button>
            <span role="tooltip" className="pointer-events-none absolute right-0 top-11 z-10 w-max rounded-lg bg-white px-3 py-2 text-xs text-neutral-700 opacity-0 shadow-lg transition group-hover/tag:opacity-100 group-focus-within/tag:opacity-100">
              <span className="font-semibold text-neutral-900">{price}</span> · earn <span className="font-semibold text-emerald-700">{earn}</span> per sale*
            </span>
          </span>
          <button type="button" className={roundBtn} aria-pressed={saved} aria-label={saved ? `Remove ${p.name} from saved` : `Save ${p.name}`} onClick={toggleSaved}>
            <Icon name="bookmark" className={`h-4 w-4 ${saved ? '[&_path]:fill-current' : ''}`} />
          </button>
        </div>
        {(p.featured || p.is_sample) && (
          <span className="pointer-events-none absolute bottom-3 left-3 z-10 flex gap-1.5">
            {p.featured && <span className="rounded-full bg-accent px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-white shadow">Featured</span>}
            {p.is_sample && <span className="rounded-full bg-amber-400 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-neutral-900 shadow">Sample listing</span>}
          </span>
        )}
      </div>
      <div className="mt-3 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-display text-lg font-semibold leading-snug text-white">
            {placeholder ? p.name : <Link to={detail} className="hover:text-glow">{p.name}</Link>}
          </h3>
          <p className="mt-0.5 text-sm text-mist">{category ? `${category} · ` : ''}{price} · <span className="text-glow">earn {earn}</span></p>
        </div>
        {promote ? (
          <Link to={promote} className="mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-line bg-white/5 text-white transition hover:bg-white hover:text-neutral-900" aria-label={promoteLabel} title={variant === 'featured' ? 'View offer' : 'Promote this product'}>
            <Icon name={variant === 'featured' ? 'arrowRight' : 'link'} className="h-5 w-5" />
          </Link>
        ) : (
          <span className="mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-line text-mist opacity-50" title="Not yet available"><Icon name="link" className="h-5 w-5" /></span>
        )}
      </div>
    </article>
  );
}

export function useCategories() {
  const [categories, setCategories] = useState<Category[]>([]);
  useEffect(() => {
    supabase.from('product_categories').select('*').order('name').then(({ data }) => setCategories((data as Category[]) ?? []));
  }, []);
  return categories;
}

const toDollars = (cents: string | null) => (cents ? (Number(cents) / 100).toString() : '');

export function MarketplaceBrowser({ showFilters = true }: { showFilters?: boolean } = {}) {
  const { affiliate } = useAuth();
  const categories = useCategories();
  const [params, setParams] = useSearchParams();
  const [items, setItems] = useState<MarketplaceCard[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const page = Math.max(1, Number(params.get('page') ?? 1) || 1);

  // Draft filter state (applied on submit)
  const [q, setQ] = useState(params.get('q') ?? '');
  const [minPrice, setMinPrice] = useState(toDollars(params.get('minPrice')));
  const [maxPrice, setMaxPrice] = useState(toDollars(params.get('maxPrice')));
  const [minComm, setMinComm] = useState(toDollars(params.get('minCommissionCents')));
  const [maxComm, setMaxComm] = useState(toDollars(params.get('maxCommissionCents')));
  const [minRate, setMinRate] = useState(params.get('minCommission') ? String(Number(params.get('minCommission')) / 100) : '');

  useEffect(() => {
    const qs = new URLSearchParams(params);
    qs.set('page', String(page));
    qs.set('pageSize', String(PAGE_SIZE));
    setItems(null);
    setError(null);
    api<{ items: MarketplaceCard[]; total: number }>(`/api/marketplace?${qs.toString()}`, { auth: false })
      .then((r) => {
        setItems(r.items);
        setTotal(r.total);
      })
      .catch((e: Error) => setError(e.message));
  }, [params, page]);

  const setParam = (k: string, v: string | null) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    if (k !== 'page') next.delete('page');
    setParams(next);
  };

  const apply = (e: React.FormEvent) => {
    e.preventDefault();
    const next = new URLSearchParams();
    for (const k of ['category', 'commissionType', 'sort', 'featured']) {
      const v = params.get(k);
      if (v) next.set(k, v);
    }
    if (q.trim()) next.set('q', q.trim());
    const put = (k: string, v: number | null, raw: string) => raw && v != null && next.set(k, String(v));
    put('minPrice', parseMoneyToCents(minPrice), minPrice);
    put('maxPrice', parseMoneyToCents(maxPrice), maxPrice);
    put('minCommissionCents', parseMoneyToCents(minComm), minComm);
    put('maxCommissionCents', parseMoneyToCents(maxComm), maxComm);
    put('minCommission', parsePercentToBps(minRate), minRate);
    setParams(next);
    setFiltersOpen(false);
  };

  const reset = () => {
    setQ(''); setMinPrice(''); setMaxPrice(''); setMinComm(''); setMaxComm(''); setMinRate('');
    setParams(new URLSearchParams());
  };

  const catName = useMemo(() => (id: string | null) => categories.find((c) => c.id === id)?.name, [categories]);
  const activeCount = ['category', 'commissionType', 'minPrice', 'maxPrice', 'minCommissionCents', 'maxCommissionCents', 'minCommission', 'featured', 'q'].filter((k) => params.get(k)).length;
  // Until a real product is published, show placeholder listings (unfiltered view only).
  const showSamples = Boolean(items && items.length === 0 && !activeCount && !error);
  const shown = showSamples ? SAMPLE_LISTINGS : items;
  const hasSamples = shown?.some((i) => i.is_sample);

  return (
    <div>
      {showFilters && (
      <form onSubmit={apply} role="search" aria-label="Filter products" className="glass mb-8 rounded-2xl p-4 md:p-5">
        <div className="flex flex-col gap-3 md:flex-row md:items-end">
          <div className="flex-1">
            <label className="label" htmlFor="mq">Search</label>
            <div className="relative">
              <Icon name="search" className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-mist" />
              <input id="mq" className="input pl-10" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search products, outcomes, topics" />
            </div>
          </div>
          <div className="md:w-56">
            <label className="label" htmlFor="msort">Sort by</label>
            <select id="msort" className="input" value={params.get('sort') ?? 'featured'} onChange={(e) => setParam('sort', e.target.value === 'featured' ? null : e.target.value)}>
              {SORTS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
          </div>
          <div className="flex gap-2">
            <button type="button" className="btn-secondary md:hidden" aria-expanded={filtersOpen} aria-controls="mfilters" onClick={() => setFiltersOpen((o) => !o)}>
              Filters{activeCount ? ` (${activeCount})` : ''}
            </button>
            <button className="btn-primary flex-1 md:flex-none" type="submit">Search</button>
          </div>
        </div>

        <div id="mfilters" className={`${filtersOpen ? 'grid' : 'hidden'} mt-4 gap-3 border-t border-line pt-4 sm:grid-cols-2 md:grid md:grid-cols-3 lg:grid-cols-6`}>
          <div>
            <label className="label" htmlFor="mcat">Category</label>
            <select id="mcat" className="input" value={params.get('category') ?? ''} onChange={(e) => setParam('category', e.target.value || null)}>
              <option value="">All categories</option>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="mctype">Commission type</label>
            <select id="mctype" className="input" value={params.get('commissionType') ?? ''} onChange={(e) => setParam('commissionType', e.target.value || null)}>
              <option value="">Any</option>
              <option value="percentage">Percentage of sale</option>
              <option value="fixed">Fixed amount</option>
            </select>
          </div>
          <fieldset className="sm:col-span-2 md:col-span-1 lg:col-span-1">
            <legend className="label">Price ($)</legend>
            <div className="flex gap-2">
              <input aria-label="Minimum price" className="input" inputMode="decimal" placeholder="Min" value={minPrice} onChange={(e) => setMinPrice(e.target.value)} />
              <input aria-label="Maximum price" className="input" inputMode="decimal" placeholder="Max" value={maxPrice} onChange={(e) => setMaxPrice(e.target.value)} />
            </div>
          </fieldset>
          <fieldset className="sm:col-span-2 md:col-span-1 lg:col-span-1">
            <legend className="label">Commission per sale ($)</legend>
            <div className="flex gap-2">
              <input aria-label="Minimum commission per sale" className="input" inputMode="decimal" placeholder="Min" value={minComm} onChange={(e) => setMinComm(e.target.value)} />
              <input aria-label="Maximum commission per sale" className="input" inputMode="decimal" placeholder="Max" value={maxComm} onChange={(e) => setMaxComm(e.target.value)} />
            </div>
          </fieldset>
          <div>
            <label className="label" htmlFor="mrate">Min. rate (%)</label>
            <input id="mrate" className="input" inputMode="decimal" placeholder="e.g. 30" value={minRate} onChange={(e) => setMinRate(e.target.value)} />
          </div>
          <div className="flex flex-col justify-end gap-2">
            <label className="flex min-h-[44px] items-center gap-2 text-sm text-white/90">
              <input type="checkbox" className="h-4 w-4 accent-accent" checked={Boolean(params.get('featured'))} onChange={(e) => setParam('featured', e.target.checked ? '1' : null)} />
              Featured only
            </label>
          </div>
          <div className="flex gap-2 sm:col-span-2 md:col-span-3 lg:col-span-6">
            <button className="btn-primary btn-sm" type="submit">Apply filters</button>
            <button className="btn-ghost btn-sm" type="button" onClick={reset}>Reset all</button>
          </div>
        </div>
      </form>
      )}

      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-sm text-mist" aria-live="polite">
        {items && (showSamples ? <span>Example listings: products coming soon</span> : <span>{total} product{total === 1 ? '' : 's'} available</span>)}
        <span className="text-xs">* Estimated gross commission per qualifying sale, before refunds.</span>
      </div>
      {hasSamples && <div className="mb-6"><Alert kind="warning">Listings marked “Sample listing” are placeholders shown until verified products are uploaded. They cannot be purchased or promoted.</Alert></div>}
      {error && <Alert kind="error">{error}</Alert>}
      {!items && !error && (
        <div className="grid gap-x-6 gap-y-10 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true" aria-label="Loading products">
          {Array.from({ length: 8 }).map((_, i) => <CardSkeleton key={i} />)}
        </div>
      )}
      {items && items.length === 0 && !showSamples && (
        <EmptyState icon="search" title="No products match these filters" action={activeCount ? <button className="btn-secondary" onClick={reset}>Clear filters</button> : undefined}>
          {activeCount ? 'Try widening your price or commission range, or clear the filters.' : 'New offers are being prepared. Check back soon.'}
        </EmptyState>
      )}
      {shown && shown.length > 0 && (
        <div className="grid gap-x-6 gap-y-10 sm:grid-cols-2 lg:grid-cols-3">
          {shown.map((p) => <ProductCard key={p.id} p={p} category={catName(p.category_id)} isAffiliate={Boolean(affiliate)} />)}
        </div>
      )}
      {items && total > PAGE_SIZE && <Pagination page={page} pageSize={PAGE_SIZE} total={total} onPage={(n) => { setParam('page', String(n)); window.scrollTo({ top: 0 }); }} />}
    </div>
  );
}
