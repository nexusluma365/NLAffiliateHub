import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { loadStripe, type StripeEmbeddedCheckout } from '@stripe/stripe-js';
import { Icon } from '../../components/icons';
import { ProductMockup } from '../../components/ProductMockup';
import { Spinner } from '../../components/ui';
import { api, ApiError } from '../../lib/api';
import { formatMoney } from '../../lib/format';
import { useSeo } from '../../lib/seo';
import { formatLabel } from '../../../shared/formats';

interface Summary {
  clientSecret: string;
  publishableKey: string;
  product: { name: string; slug: string; imageUrl: string | null; priceCents: number; currency: string; description: string; format: string };
}

/** One request id per tab and product, so a reload reuses the same checkout instead of creating another. */
function requestIdFor(slug: string): string {
  const key = `nl:checkout:${slug}`;
  let id = sessionStorage.getItem(key);
  if (!id) {
    id = (crypto.randomUUID?.() ?? `${Date.now()}${Math.random()}`).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40);
    sessionStorage.setItem(key, id);
  }
  return id;
}

/** /checkout/<slug>: product summary next to Stripe Embedded Checkout. Pay URLs land here. */
export default function CheckoutPage() {
  const { slug = '' } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [summary, setSummary] = useState<Summary | null>(null);
  const [ready, setReady] = useState(false);
  const mountRef = useRef<HTMLDivElement>(null);
  useSeo({ title: summary ? `Checkout: ${summary.product.name}` : 'Secure checkout', noindex: true });

  useEffect(() => {
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) { navigate('/marketplace', { replace: true }); return; }
    let cancelled = false;
    let checkout: StripeEmbeddedCheckout | null = null;
    const nlc = params.get('nlc');
    const email = params.get('email');
    (async () => {
      try {
        const s = await api<Summary>('/api/checkout/embedded', {
          auth: false,
          body: { slug, requestId: requestIdFor(slug), ...(nlc ? { clickId: nlc } : {}), ...(email ? { email } : {}) },
        });
        if (cancelled) return;
        setSummary(s);
        const stripe = await loadStripe(s.publishableKey);
        if (!stripe || cancelled) return;
        checkout = await stripe.initEmbeddedCheckout({ fetchClientSecret: async () => s.clientSecret });
        if (cancelled) { checkout.destroy(); return; }
        if (mountRef.current) { checkout.mount(mountRef.current); setReady(true); }
      } catch (err) {
        if (cancelled) return;
        const code = err instanceof ApiError ? err.code : 'unavailable';
        // Session reused after it was completed or expired: start a fresh one.
        if (code === 'checkout_unavailable') sessionStorage.removeItem(`nl:checkout:${slug}`);
        navigate(`/checkout/unavailable?product=${encodeURIComponent(slug)}&reason=${encodeURIComponent(code ?? 'unavailable')}`, { replace: true });
      }
    })();
    return () => { cancelled = true; checkout?.destroy(); };
  }, [slug, params, navigate]);

  const p = summary?.product;
  const price = p ? formatMoney(p.priceCents, p.currency) : '';
  return (
    <div className="mx-auto max-w-6xl py-4 sm:py-8">
      <header className="mb-8">
        <p className="eyebrow">Secure checkout</p>
        <h1 className="display mt-3 text-3xl sm:text-4xl">Checkout</h1>
        <p className="mt-2 text-mist">Enter your payment details to complete your order. Your download is ready the moment payment succeeds.</p>
      </header>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] lg:items-start">
        <aside className="card space-y-5 p-5 sm:p-6 lg:sticky lg:top-24" aria-label="Order summary">
          <h2 className="font-display text-xl font-semibold text-white">Order summary</h2>
          {p ? (
            <>
              <ProductMockup format={p.format} src={p.imageUrl} name={p.name} />
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-glow">{formatLabel(p.format)}</p>
                <p className="mt-1 font-display text-lg font-semibold leading-snug text-white">{p.name}</p>
                {p.description && <p className="mt-1.5 text-sm leading-relaxed text-mist">{p.description}</p>}
              </div>
              <dl className="space-y-2 rounded-xl border border-line bg-night/40 p-4 text-sm">
                <div className="flex justify-between"><dt className="text-mist">Price</dt><dd className="text-white">{price}</dd></div>
                <div className="flex justify-between border-t border-line pt-2 font-semibold"><dt className="text-white">Total due today</dt><dd className="text-white">{price}</dd></div>
              </dl>
              <ul className="space-y-2 text-sm text-white/85">
                <li className="flex gap-2"><Icon name="download" className="mt-0.5 h-4 w-4 shrink-0 text-glow" />Instant download right after payment</li>
                <li className="flex gap-2"><Icon name="mail" className="mt-0.5 h-4 w-4 shrink-0 text-glow" />Your download link is also emailed to you</li>
              </ul>
            </>
          ) : (
            <Spinner label="Loading your order…" />
          )}
        </aside>

        <section aria-label="Payment" className="overflow-hidden rounded-2xl bg-white p-2 shadow-[0_30px_80px_-30px_rgba(47,102,234,.45)] ring-1 ring-white/10 sm:p-4">
          {!ready && <div className="flex min-h-[420px] items-center justify-center text-neutral-500"><span className="text-sm">Loading secure payment form…</span></div>}
          <div ref={mountRef} />
        </section>
      </div>

      <p className="mt-6 flex items-center justify-center gap-2 text-sm text-mist">
        <Icon name="shield" className="h-4 w-4" />
        Payments are encrypted and processed securely. <span className="font-semibold text-white">Powered by Stripe</span>
      </p>
    </div>
  );
}
