// SEO head generation shared by the browser (useSeo), the build-time head prerender,
// and the edge function that injects product metadata for /marketplace/:slug.

export interface SeoMeta {
  title: string;
  description: string;
  path: string; // canonical path, e.g. "/marketplace"
  image?: string | null;
  type?: 'website' | 'product' | 'article';
  noindex?: boolean;
  jsonLd?: Record<string, unknown> | null;
}

export const SITE_NAME = 'Nexus Luma Affiliate Marketplace';
export const DEFAULT_DESCRIPTION =
  'Promote curated digital products with ready-made sales pages, checkout and delivery. We handle the product. You earn the commission on qualifying sales.';

export function escapeAttr(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function fullTitle(title: string): string {
  return title.includes('Nexus Luma') ? title : `${title} | Nexus Luma`;
}

export function truncate(s: string, max = 158): string {
  const clean = s.replace(/\s+/g, ' ').trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1).replace(/\s+\S*$/, '')}…`;
}

/** Renders the block that sits between <!--seo:start--> and <!--seo:end--> in index.html. */
export function renderHead(meta: SeoMeta, origin: string): string {
  const base = origin.replace(/\/$/, '');
  const url = `${base}${meta.path}`;
  const title = escapeAttr(fullTitle(meta.title));
  const desc = escapeAttr(truncate(meta.description));
  const image = meta.image ? escapeAttr(meta.image.startsWith('http') ? meta.image : `${base}${meta.image}`) : `${base}/og-image.svg`;
  const tags = [
    `<title>${title}</title>`,
    `<meta name="description" content="${desc}" />`,
    `<link rel="canonical" href="${escapeAttr(url)}" />`,
    meta.noindex ? `<meta name="robots" content="noindex, nofollow" />` : `<meta name="robots" content="index, follow" />`,
    `<meta property="og:site_name" content="${escapeAttr(SITE_NAME)}" />`,
    `<meta property="og:type" content="${meta.type === 'product' ? 'product' : 'website'}" />`,
    `<meta property="og:title" content="${title}" />`,
    `<meta property="og:description" content="${desc}" />`,
    `<meta property="og:url" content="${escapeAttr(url)}" />`,
    `<meta property="og:image" content="${image}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${title}" />`,
    `<meta name="twitter:description" content="${desc}" />`,
  ];
  if (meta.jsonLd) {
    // "<" is escaped so the JSON can never close the script element.
    tags.push(`<script type="application/ld+json">${JSON.stringify(meta.jsonLd).replace(/</g, '\\u003c')}</script>`);
  }
  return tags.join('\n    ');
}

export function injectHead(html: string, meta: SeoMeta, origin: string): string {
  const start = '<!--seo:start-->';
  const end = '<!--seo:end-->';
  const i = html.indexOf(start);
  const j = html.indexOf(end);
  if (i === -1 || j === -1 || j < i) return html;
  return `${html.slice(0, i + start.length)}\n    ${renderHead(meta, origin)}\n    ${html.slice(j)}`;
}

export interface ProductSeoInput {
  name: string;
  slug: string;
  short_description: string;
  transformation_description: string;
  image_url: string | null;
  price_cents: number;
  currency: string;
}

export function productSeo(p: ProductSeoInput): SeoMeta {
  return {
    title: `${p.name} — Affiliate Opportunity`,
    description: p.transformation_description || p.short_description || DEFAULT_DESCRIPTION,
    path: `/marketplace/${p.slug}`,
    image: p.image_url,
    type: 'product',
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'Product',
      name: p.name,
      description: truncate(p.short_description || p.transformation_description, 300),
      ...(p.image_url ? { image: p.image_url } : {}),
      brand: { '@type': 'Brand', name: 'Nexus Luma' },
      offers: {
        '@type': 'Offer',
        price: (p.price_cents / 100).toFixed(2),
        priceCurrency: p.currency.toUpperCase(),
        availability: 'https://schema.org/InStock',
      },
    },
  };
}

/** Public routes with fixed metadata (also baked into static HTML at build time). */
export const STATIC_ROUTES: SeoMeta[] = [
  { path: '/', title: 'Nexus Luma Affiliate Marketplace — We Handle the Product. You Earn the Commission.', description: DEFAULT_DESCRIPTION },
  { path: '/marketplace', title: 'Affiliate Marketplace — Discover. Promote. Earn.', description: 'Browse curated digital products, compare commission terms, and get a tracked promotional link for each offer.' },
  { path: '/affiliate/signup', title: 'Become an Affiliate', description: 'Create your Nexus Luma affiliate account to discover digital products, access promotional links and track your affiliate activity.' },
  { path: '/affiliate/login', title: 'Affiliate Log In', description: 'Log in to your Nexus Luma affiliate dashboard.' },
  { path: '/contact', title: 'Contact & Support', description: 'Questions about the Nexus Luma affiliate program or a purchase? Contact our team.' },
  { path: '/terms', title: 'Terms and Conditions', description: 'Terms and conditions for using Nexus Luma.' },
  { path: '/privacy', title: 'Privacy Policy', description: 'How Nexus Luma collects and protects personal information.' },
  { path: '/affiliate-agreement', title: 'Affiliate Program Agreement', description: 'Terms that govern participation in the Nexus Luma affiliate program.' },
  { path: '/refund-policy', title: 'Refund Policy', description: 'Refund policy for Nexus Luma digital products.' },
];
