import { z } from 'zod';
import { estimateCommissionCents } from '../../shared/money';
import type { Deps } from '../deps';
import { badRequest } from '../errors';
import type { Product } from '../repo/types';

const querySchema = z.object({
  q: z.string().max(80).optional(),
  category: z.string().uuid().optional(),
  minPrice: z.coerce.number().int().min(0).optional(),
  maxPrice: z.coerce.number().int().min(0).optional(),
  minCommission: z.coerce.number().int().min(0).max(10000).optional(),
  featured: z.enum(['1', 'true']).optional(),
  real: z.enum(['1', 'true']).optional(),
  commissionType: z.enum(['percentage', 'fixed']).optional(),
  minCommissionCents: z.coerce.number().int().min(0).optional(),
  maxCommissionCents: z.coerce.number().int().min(0).optional(),
  sort: z.enum(['featured', 'newest', 'price_asc', 'price_desc', 'commission_desc']).default('featured'),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  pageSize: z.coerce.number().int().min(1).max(48).default(24),
});

export interface MarketplaceCard {
  id: string;
  slug: string;
  name: string;
  category_id: string | null;
  image_url: string | null;
  format: string;
  transformation_description: string;
  short_description: string;
  price_cents: number;
  currency: string;
  commission_type: 'percentage' | 'fixed';
  commission_value: number;
  commission_display: string;
  estimated_commission_cents: number;
  featured: boolean;
  is_sample: boolean;
  published_at: string | null;
  /** Public customer-facing sales page (without any affiliate token). */
  sales_page_url: string | null;
}

export function toCard(p: Product): MarketplaceCard {
  return {
    id: p.id,
    slug: p.slug,
    name: p.name,
    category_id: p.category_id,
    image_url: p.image_url,
    format: p.format ?? 'guide',
    transformation_description: p.transformation_description,
    short_description: p.short_description,
    price_cents: p.price_cents,
    currency: p.currency,
    commission_type: p.commission_type,
    commission_value: p.commission_value,
    commission_display: p.commission_display,
    estimated_commission_cents: estimateCommissionCents(p.price_cents, p.commission_type, p.commission_value),
    featured: p.featured,
    is_sample: p.is_sample,
    published_at: p.published_at ?? null,
    // Products without a custom page use the hosted sales page.
    sales_page_url: p.sales_page_url ?? `/offer/${p.slug}`,
  };
}

export async function listMarketplace(deps: Deps, params: Record<string, string>) {
  const parsed = querySchema.safeParse(params);
  if (!parsed.success) throw badRequest('Invalid filters.');
  const q = parsed.data;
  const { items, total } = await deps.repo.listPublishedProducts({
    search: q.q,
    categoryId: q.category,
    minPriceCents: q.minPrice,
    maxPriceCents: q.maxPrice,
    minCommissionBps: q.minCommission,
    featuredOnly: Boolean(q.featured),
    excludeSamples: Boolean(q.real),
    commissionType: q.commissionType,
    minCommissionCents: q.minCommissionCents,
    maxCommissionCents: q.maxCommissionCents,
    sort: q.sort,
    page: q.page,
    pageSize: q.pageSize,
  });
  // Defence in depth: never return anything that is not published.
  const cards = items.filter((p) => p.status === 'published').map(toCard);
  return { items: cards, total, page: q.page, pageSize: q.pageSize };
}
