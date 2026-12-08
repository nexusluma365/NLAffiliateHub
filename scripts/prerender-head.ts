// Post-build step: writes dist/<route>/index.html for each static public route with its own
// <title>, description, canonical and Open Graph tags baked in (served before the SPA fallback).
// Product pages get the same treatment at request time from netlify/edge-functions/product-meta.ts.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { injectHead, STATIC_ROUTES } from '../shared/seo';

const dist = join(process.cwd(), 'dist');
const origin = process.env.APP_BASE_URL || process.env.URL || 'https://affiliates.example.com';
const shell = readFileSync(join(dist, 'index.html'), 'utf8');

for (const route of STATIC_ROUTES) {
  const html = injectHead(shell, route, origin);
  const file = route.path === '/' ? join(dist, 'index.html') : join(dist, route.path, 'index.html');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, html);
}
// Robots: make the sitemap URL absolute for this deployment.
const robots = readFileSync(join(dist, 'robots.txt'), 'utf8').replace('Sitemap: /sitemap.xml', `Sitemap: ${origin.replace(/\/$/, '')}/sitemap.xml`);
writeFileSync(join(dist, 'robots.txt'), robots);
console.log(`prerendered head for ${STATIC_ROUTES.length} routes (origin ${origin})`);
