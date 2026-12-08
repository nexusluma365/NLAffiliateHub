import type { ReactNode } from 'react';
import { Icon } from '../../components/icons';

/** Split auth layout: form on the left, brand/value panel on the right (hidden on small screens). */
export function AuthShell({ eyebrow, title, intro, children, aside }: { eyebrow?: string; title: string; intro?: ReactNode; children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="relative">
      <div className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_top_right,rgba(50,125,255,0.2),transparent_60%)]" aria-hidden />
      <div className="container-site grid gap-12 py-12 md:py-16 lg:grid-cols-[1fr_0.9fr] lg:items-start">
        <div className="mx-auto w-full max-w-lg lg:mx-0">
          {eyebrow && <p className="eyebrow">{eyebrow}</p>}
          <h1 className="display mt-3 text-3xl sm:text-4xl">{title}</h1>
          {intro && <div className="mt-4 text-mist">{intro}</div>}
          <div className="mt-8">{children}</div>
        </div>
        <aside className="hidden lg:block" aria-label="Why join">
          {aside ?? (
            <div className="glass relative overflow-hidden rounded-3xl p-8">
              <div className="absolute inset-0 -z-10 bg-stars opacity-50" aria-hidden />
              <p className="eyebrow">We handle the product</p>
              <p className="display mt-3 text-3xl">You earn the <span className="gradient-text">commission.</span></p>
              <ul className="mt-8 space-y-4 text-sm text-white/90">
                {[
                  ['box', 'Curated, licensed digital products with dedicated sales pages'],
                  ['link', 'A unique tracked link for every product you choose'],
                  ['cart', 'Checkout, delivery and customer support handled for you'],
                  ['chart', 'Conversions and commission status in one dashboard'],
                ].map(([icon, t]) => (
                  <li key={t} className="flex gap-3"><span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-glow/25 bg-accent/15"><Icon name={icon as 'box'} className="h-4 w-4 text-white" /></span><span className="pt-2">{t}</span></li>
                ))}
              </ul>
              <p className="mt-8 text-xs text-mist">Earnings depend on your audience and results and are not guaranteed.</p>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
