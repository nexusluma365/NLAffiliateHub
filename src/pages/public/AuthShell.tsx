import type { ReactNode } from 'react';
import { Icon } from '../../components/icons';

/** Auth page: white form card with navy depth on the left, short value panel on the right (desktop). */
export function AuthShell({ eyebrow, title, intro, children, aside, narrow = false }: { eyebrow?: string; title: string; intro?: ReactNode; children: ReactNode; aside?: ReactNode | false; narrow?: boolean }) {
  const showAside = aside !== false && !narrow;
  return (
    <div className={`mx-auto grid w-full gap-10 px-4 py-10 sm:px-6 md:py-14 ${showAside ? 'max-w-6xl lg:grid-cols-[minmax(0,1fr)_minmax(0,0.85fr)] lg:items-start' : 'max-w-lg'}`}>
      <section className="card animate-fadeUp p-6 sm:p-8">
        {eyebrow && <p className="eyebrow">{eyebrow}</p>}
        <h1 className="display mt-2 text-3xl sm:text-[2.1rem]">{title}</h1>
        {intro && <div className="mt-3 text-mist">{intro}</div>}
        <div className="mt-7">{children}</div>
      </section>
      {showAside && (
        <aside className="hidden animate-fadeUp lg:block" style={{ animationDelay: '80ms' }} aria-label="Why join">
          {aside ?? (
            <div className="card p-8">
              <p className="eyebrow">We handle the product</p>
              <p className="display mt-3 text-3xl">You earn the commission.</p>
              <ol className="mt-8 space-y-5 text-sm">
                {[
                  ['user', 'Create your free account', 'Name, email and a password — that’s it.'],
                  ['link', 'Choose up to two products', 'Your unique tracking links are created instantly.'],
                  ['megaphone', 'Share your links', 'Use the ready-made captions, emails and images.'],
                  ['wallet', 'Get paid', 'Track clicks, sales and commissions live; payouts by Stripe or PayPal.'],
                ].map(([icon, t, d], i) => (
                  <li key={t} className="flex gap-4">
                    <span className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent text-white shadow-cta">
                      <Icon name={icon as 'user'} className="h-4 w-4" />
                      <span className="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-white text-[10px] font-bold text-accent shadow">{i + 1}</span>
                    </span>
                    <span><span className="block font-semibold text-white">{t}</span><span className="text-mist">{d}</span></span>
                  </li>
                ))}
              </ol>
              <p className="mt-8 text-xs text-mist">Earnings depend on your audience and results and are not guaranteed.</p>
            </div>
          )}
        </aside>
      )}
    </div>
  );
}
