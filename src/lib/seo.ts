import { useEffect } from 'react';
import { fullTitle, truncate, type SeoMeta } from '../../shared/seo';

function setMeta(attr: 'name' | 'property', key: string, value: string) {
  let el = document.head.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.content = value;
}

/** Keeps <head> in sync during client-side navigation (static HTML is prerendered at build). */
export function useSeo(meta: Partial<SeoMeta> & { title: string }) {
  const { title, description, path, image, noindex, jsonLd } = meta;
  const jsonKey = jsonLd ? JSON.stringify(jsonLd) : '';
  useEffect(() => {
    const t = fullTitle(title);
    document.title = t;
    const url = `${window.location.origin}${path ?? window.location.pathname}`;
    if (description) {
      setMeta('name', 'description', truncate(description));
      setMeta('property', 'og:description', truncate(description));
    }
    setMeta('property', 'og:title', t);
    setMeta('property', 'og:url', url);
    if (image) setMeta('property', 'og:image', image);
    setMeta('name', 'robots', noindex ? 'noindex, nofollow' : 'index, follow');
    let canonical = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (!canonical) {
      canonical = document.createElement('link');
      canonical.rel = 'canonical';
      document.head.appendChild(canonical);
    }
    canonical.href = url;
    document.head.querySelectorAll('script[data-seo-jsonld]').forEach((s) => s.remove());
    if (jsonKey) {
      const s = document.createElement('script');
      s.type = 'application/ld+json';
      s.dataset.seoJsonld = '1';
      s.textContent = jsonKey;
      document.head.appendChild(s);
    }
  }, [title, description, path, image, noindex, jsonKey]);
}
