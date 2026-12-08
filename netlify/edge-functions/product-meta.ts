// Injects product-specific <title>, description, Open Graph, canonical and Product JSON-LD
// into the SPA shell for /marketplace/:slug, so crawlers and link previews see real data.
// Reads only published products through Supabase's REST API with the public anon key (RLS applies).
import { injectHead, productSeo, type ProductSeoInput } from '../../shared/seo.ts';

declare const Netlify: { env: { get(name: string): string | undefined } };

export default async (request: Request, context: { next: () => Promise<Response> }) => {
  const res = await context.next();
  const slug = new URL(request.url).pathname.split('/')[2] ?? '';
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) || !(res.headers.get('content-type') ?? '').includes('text/html')) return res;
  const url = Netlify.env.get('SUPABASE_URL');
  const key = Netlify.env.get('SUPABASE_ANON_KEY');
  const origin = Netlify.env.get('APP_BASE_URL') ?? new URL(request.url).origin;
  if (!url || !key) return res;
  try {
    const api = `${url}/rest/v1/products?slug=eq.${slug}&status=eq.published&select=name,slug,short_description,transformation_description,image_url,price_cents,currency&limit=1`;
    const r = await fetch(api, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
    const rows = (await r.json()) as ProductSeoInput[];
    if (!rows?.[0]) return res;
    const html = injectHead(await res.text(), productSeo(rows[0]), origin);
    const headers = new Headers(res.headers);
    headers.delete('content-length');
    return new Response(html, { status: res.status, headers });
  } catch {
    return res; // never break the page because of metadata
  }
};

export const config = { path: '/marketplace/*' };
