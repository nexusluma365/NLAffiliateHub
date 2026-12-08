import type { Config } from '@netlify/functions';
import { STATIC_ROUTES } from '../../shared/seo';
import { getEnv } from '../../server/env';
import { createServiceClient } from '../../server/repo/supabase';

// Dynamic sitemap: static public routes + every published, non-sample product.
export default async () => {
  const env = getEnv();
  const base = env.APP_BASE_URL.replace(/\/$/, '');
  const db = createServiceClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY);
  const { data } = await db.from('products').select('slug, updated_at').eq('status', 'published').eq('is_sample', false).limit(5000);
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const urls = [
    ...STATIC_ROUTES.map((r) => `<url><loc>${esc(base + r.path)}</loc></url>`),
    ...(data ?? []).map((p) => `<url><loc>${esc(`${base}/marketplace/${p.slug}`)}</loc><lastmod>${new Date(p.updated_at as string).toISOString()}</lastmod></url>`),
  ];
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`;
  return new Response(xml, { headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600' } });
};

export const config: Config = { path: '/sitemap.xml' };
