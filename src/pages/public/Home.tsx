import { useEffect, useState } from 'react';
import { BRAND } from '../../lib/brand';
import { useParallax } from '../../lib/parallax';
import { Link } from 'react-router-dom';
import { HeroOrbit } from '../../components/home/HeroOrbit';
import { InfraDiagram } from '../../components/home/InfraDiagram';
import { Icon, type IconName } from '../../components/icons';
import { ProductCard, useCategories } from '../../components/MarketplaceBrowser';
import { Accordion, CardSkeleton, Reveal } from '../../components/ui';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { useSeo } from '../../lib/seo';
import { useSiteContent } from '../../lib/siteContent';
import type { MarketplaceCard } from '../../lib/types';
import { DEFAULT_DESCRIPTION } from '../../../shared/seo';

function SectionHeading({ eyebrow, lines, children, center = false }: { eyebrow: string; lines: string[]; children?: React.ReactNode; center?: boolean }) {
  return (
    <Reveal className={center ? 'mx-auto max-w-3xl text-center' : 'max-w-3xl'}>
      <p className="eyebrow">{eyebrow}</p>
      <h2 className="display mt-4 text-4xl sm:text-5xl lg:text-6xl">
        {lines.map((l, i) => (
          <span key={l} className={`block ${i === lines.length - 1 ? 'gradient-text' : ''}`}>{l}</span>
        ))}
      </h2>
      {children && <p className={`mt-6 text-base leading-relaxed text-mist md:text-lg ${center ? 'mx-auto max-w-2xl' : ''}`}>{children}</p>}
    </Reveal>
  );
}

const FEATURES: { title: string; text: string; icon: IconName }[] = [
  { title: 'Products Ready to Promote', text: 'Discover digital products across multiple categories, each with a dedicated offer page and clearly displayed commission terms.', icon: 'box' },
  { title: 'Your Own Tracking Links', text: 'Choose an offer, access your unique promotional link, and start sharing with your audience.', icon: 'link' },
  { title: 'Performance You Can Follow', text: 'View attributed conversions, commission activity, and payout status from your affiliate dashboard.', icon: 'chart' },
];

const STEPS: { title: string; text: string }[] = [
  { title: 'Create Your Account', text: 'Join the Nexus Luma affiliate marketplace and access available opportunities.' },
  { title: 'Choose Your Products', text: 'Browse the marketplace and select digital products that fit your audience.' },
  { title: 'Get Your Promo Links', text: 'Access product-specific referral links, sales pages, and approved promotional resources.' },
  { title: 'Promote & Track', text: 'Share your links and monitor qualifying sales, commissions, and payout progress.' },
];

export default function Home() {
  useSeo({ title: 'Nexus Luma Affiliate Marketplace — We Handle the Product. You Earn the Commission.', description: DEFAULT_DESCRIPTION, path: '/' });
  const { affiliate } = useAuth();
  const { faq } = useSiteContent();
  const categories = useCategories();
  const [featured, setFeatured] = useState<MarketplaceCard[] | null>(null);

  useEffect(() => {
    // Real, published, non-sample featured products only.
    api<{ items: MarketplaceCard[] }>('/api/marketplace?featured=1&real=1&pageSize=6', { auth: false })
      .then((r) => setFeatured(r.items))
      .catch(() => setFeatured([]));
  }, []);

  return (
    <div className="overflow-x-clip">
      {/* ---------------------------------------------------------------- HERO */}
      <Hero isAffiliate={Boolean(affiliate)} />

      {/* ------------------------------------------------------- OPPORTUNITY */}
      <section className="section relative" aria-labelledby="opportunity">
        <div className="container-site">
          <div id="opportunity" className="sr-only">Your audience. Our products. Shared opportunity.</div>
          <SectionHeading eyebrow="The opportunity" lines={['Your audience.', 'Our products.', 'Shared opportunity.']}>
            You don't need to create a course, build a sales funnel, or manage digital downloads to participate. Nexus Luma brings the products and sales infrastructure together, so you can focus on connecting the right offers with the right people.
          </SectionHeading>
          <p className="mt-6 max-w-2xl text-sm italic text-mist">“You've already built the audience. We've already built the products. Let's turn that connection into an income opportunity.”</p>
          <ul className="mt-14 grid gap-5 md:grid-cols-3">
            {FEATURES.map((f, i) => (
              <Reveal as="li" key={f.title} delay={i * 90} className="h-full">
                <div className="card card-hover group h-full p-7">
                  <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-glow/25 bg-gradient-to-br from-accent/30 to-transparent shadow-glow transition group-hover:scale-105">
                    <Icon name={f.icon} className="h-6 w-6 text-white" />
                  </div>
                  <h3 className="mt-6 text-xl font-semibold text-white">{f.title}</h3>
                  <p className="mt-3 text-sm leading-relaxed text-mist">{f.text}</p>
                </div>
              </Reveal>
            ))}
          </ul>
        </div>
      </section>

      {/* ------------------------------------------------------- HOW IT WORKS */}
      <section id="how-it-works" className="section relative border-y border-line bg-deep/40" aria-labelledby="how-title">
        <div className="container-site">
          <div id="how-title"><SectionHeading eyebrow="How it works" lines={['Four steps.', 'One simple system.']} center /></div>
          <ol className="relative mt-16 grid gap-10 lg:grid-cols-4 lg:gap-6">
            <div className="absolute left-[23px] top-6 h-[calc(100%-3rem)] w-px bg-gradient-to-b from-glow/60 via-accent/30 to-transparent lg:left-[12%] lg:right-[12%] lg:top-6 lg:h-px lg:w-auto lg:bg-gradient-to-r" aria-hidden />
            {STEPS.map((s, i) => (
              <Reveal as="li" key={s.title} delay={i * 120} className="relative flex gap-5 lg:flex-col lg:items-center lg:text-center">
                <span className="relative z-10 flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-glow/40 bg-night font-display text-lg font-bold text-glow shadow-glow">{i + 1}</span>
                <div>
                  <h3 className="text-lg font-semibold text-white lg:mt-5">{s.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-mist">{s.text}</p>
                </div>
              </Reveal>
            ))}
          </ol>
          <div className="mt-14 text-center">
            <Link to={affiliate ? '/dashboard/my-products#choose' : '/affiliate/signup'} className="btn-primary">{affiliate ? 'Choose your products' : 'Create your account'}</Link>
          </div>
        </div>
      </section>

      {/* --------------------------------------------------- FEATURED PRODUCTS */}
      <section className="section" aria-labelledby="featured-title">
        <div className="container-site">
          <div className="flex flex-wrap items-end justify-between gap-6">
            <div id="featured-title"><SectionHeading eyebrow="Featured offers" lines={['Find products', 'worth sharing.']}>Explore digital solutions designed around real problems, practical skills, and meaningful customer outcomes.</SectionHeading></div>
            <Link to="/marketplace" className="btn-secondary">Explore All Products <Icon name="arrowRight" className="h-4 w-4" /></Link>
          </div>
          <div className="mt-12">
            {!featured && <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">{Array.from({ length: 3 }).map((_, i) => <CardSkeleton key={i} />)}</div>}
            {featured && featured.length === 0 && (
              <div className="card flex flex-col items-center gap-4 py-14 text-center">
                <Icon name="sparkle" className="h-8 w-8 text-white" />
                <p className="max-w-md text-mist">Featured offers will appear here as soon as they are published. Browse the full marketplace to see what is available today.</p>
                <Link to="/marketplace" className="btn-primary">Explore All Products</Link>
              </div>
            )}
            {featured && featured.length > 0 && (
              <div className="grid gap-x-6 gap-y-10 sm:grid-cols-2 lg:grid-cols-3">
                {featured.map((p, i) => (
                  <Reveal key={p.id} delay={i * 70}>
                    <FeaturedCard p={p} category={categories.find((c) => c.id === p.category_id)?.name} isAffiliate={Boolean(affiliate)} />
                  </Reveal>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* ------------------------------------------------------------- WHY */}
      <section id="why" className="section relative overflow-hidden border-y border-line" aria-labelledby="why-title">
        <div className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_right,rgba(50,125,255,0.18),transparent_60%)]" aria-hidden />
        <div className="container-site grid items-center gap-12 lg:grid-cols-2">
          <div id="why-title">
            <SectionHeading eyebrow="Why partner with us" lines={['You bring the audience.', 'We bring the infrastructure.']}>
              Every successful digital offer needs more than a product. It needs a clear message, a purchasing experience, reliable delivery, and a way to track results. Nexus Luma brings those pieces together.
            </SectionHeading>
            <ul className="mt-8 grid gap-3 text-sm text-white/90 sm:grid-cols-2">
              {['Licensed digital products', 'Dedicated sales pages', 'Secure Stripe checkout', 'Automated digital delivery', 'Automatic referral tracking', 'Customer support handled'].map((t) => (
                <li key={t} className="flex items-center gap-2"><Icon name="check" className="h-4 w-4 text-white" />{t}</li>
              ))}
            </ul>
            <Link to={affiliate ? '/dashboard' : '/affiliate/signup'} className="btn-primary mt-10">{affiliate ? 'Open my dashboard' : 'Become an Affiliate'}</Link>
          </div>
          <Reveal><InfraDiagram /></Reveal>
        </div>
      </section>

      {/* -------------------------------------------------- DASHBOARD PREVIEW */}
      <section className="section" aria-labelledby="preview-title">
        <div className="container-site">
          <div id="preview-title"><SectionHeading eyebrow="Your dashboard" lines={['Your business activity.', 'One dashboard.']} center>
            Keep your promotional links, selected offers, attributed sales, and commission information organized in one place.
          </SectionHeading></div>
          <Reveal className="mt-14"><DashboardPreview /></Reveal>
          <div className="mt-12 text-center">
            <Link to={affiliate ? '/dashboard' : '/affiliate/signup'} className="btn-primary px-7 py-3.5 text-base">{affiliate ? 'Open My Dashboard' : 'Create Your Affiliate Account'}</Link>
          </div>
        </div>
      </section>

      {/* -------------------------------------------------------------- FAQ */}
      <section id="faq" className="section border-t border-line bg-deep/40" aria-labelledby="faq-title">
        <div className="container-site grid gap-12 lg:grid-cols-[1fr_1.4fr]">
          <div id="faq-title">
            <SectionHeading eyebrow="FAQ" lines={['Questions,', 'answered.']}>
              Everything you need to know about how the program works. For anything else, <Link className="text-glow underline-offset-4 hover:underline" to="/contact">contact our team</Link>.
            </SectionHeading>
          </div>
          <Reveal><Accordion items={faq.map((f) => ({ q: f.q, a: f.a }))} /></Reveal>
        </div>
      </section>

      {/* -------------------------------------------------------- FINAL CTA */}
      <section className="relative overflow-hidden py-24 md:py-36" aria-labelledby="final-title">
        <div className="pointer-events-none absolute inset-0 -z-10" aria-hidden>
          <div className="absolute inset-0 bg-stars opacity-60" />
          <div className="absolute left-1/2 top-1/2 h-[520px] w-[min(900px,140vw)] -translate-x-1/2 -translate-y-1/2"><div className="h-full w-full animate-aurora rounded-full bg-[radial-gradient(closest-side,rgba(47,102,234,0.45),transparent)] blur-3xl" /></div>
          <div className="planet top-[78%] opacity-70" />
        </div>
        <div className="container-site text-center">
          <Reveal>
            <h2 id="final-title" className="display mx-auto max-w-4xl text-4xl sm:text-6xl lg:text-7xl">
              <span className="block">The products are ready.</span>
              <span className="gradient-text block">Your next move is yours.</span>
            </h2>
            <p className="mx-auto mt-6 max-w-2xl text-base text-mist md:text-lg">Explore the marketplace, choose the offers that fit your audience, and start building your affiliate strategy with Nexus Luma.</p>
            <div className="mt-10 flex flex-col justify-center gap-3 sm:flex-row">
              <Link to={affiliate ? '/dashboard/my-products#choose' : '/affiliate/signup'} className="btn-primary px-8 py-3.5 text-base">Join the Marketplace</Link>
              <Link to="/marketplace" className="btn-secondary px-8 py-3.5 text-base">Browse Products</Link>
            </div>
          </Reveal>
        </div>
      </section>
    </div>
  );
}

function FeaturedCard(props: { p: MarketplaceCard; category?: string; isAffiliate: boolean }) {
  return <ProductCard {...props} variant="featured" />;
}

/** Illustrative preview only — clearly labelled; it never shows real or implied earnings. */
function DashboardPreview() {
  const rows = [
    ['Product A', 'Conversion attributed', 'Pending'],
    ['Product B', 'Commission approved', 'Approved'],
    ['Product A', 'Payout confirmed', 'Paid'],
  ];
  return (
    <figure className="relative mx-auto max-w-5xl">
      <div className="pointer-events-none absolute -inset-6 -z-10 rounded-[2.5rem] bg-accent/20 blur-3xl" aria-hidden />
      <div className="glass overflow-hidden rounded-3xl">
        <div className="flex items-center gap-2 border-b border-line px-5 py-3">
          <span className="h-2.5 w-2.5 rounded-full bg-white/20" /><span className="h-2.5 w-2.5 rounded-full bg-white/20" /><span className="h-2.5 w-2.5 rounded-full bg-white/20" />
          <span className="ml-3 text-xs text-mist">Affiliate dashboard</span>
          <span className="ml-auto rounded-full border border-amber-400/30 bg-amber-400/10 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-amber-200">Illustrative preview · sample data</span>
        </div>
        <div className="grid gap-4 p-5 md:grid-cols-[180px_1fr] md:p-6">
          <div className="hidden space-y-2 md:block" aria-hidden>
            {['Dashboard', 'My Products', 'Analytics', 'Commissions'].map((l, i) => (
              <div key={l} className={`rounded-lg px-3 py-2 text-xs ${i === 0 ? 'bg-accent/20 text-white' : 'text-mist'}`}>{l}</div>
            ))}
          </div>
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
              {[['Selected products', '—'], ['Referral visits', '—'], ['Conversions', '—'], ['Pending', '$ —'], ['Paid', '$ —']].map(([l, v]) => (
                <div key={l} className="rounded-xl border border-line bg-white/[0.03] p-3">
                  <div className="text-[10px] uppercase tracking-wider text-mist">{l}</div>
                  <div className="mt-1 font-display text-lg font-semibold text-white">{v}</div>
                </div>
              ))}
            </div>
            <div className="rounded-xl border border-line">
              <div className="border-b border-line px-4 py-2 text-xs font-semibold uppercase tracking-wider text-mist">Recent activity</div>
              <ul className="divide-y divide-line text-xs">
                {rows.map(([p, a, s], i) => (
                  <li key={i} className="flex items-center justify-between gap-2 px-4 py-2.5"><span className="text-white/90">{p}</span><span className="hidden text-mist sm:inline">{a}</span><span className="rounded-full bg-white/5 px-2 py-0.5 text-[10px] text-glow">{s}</span></li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </div>
      <figcaption className="mt-4 text-center text-xs text-mist">Illustration of the dashboard layout. Figures are intentionally blank — your dashboard shows your own tracked clicks, sales and commissions.</figcaption>
    </figure>
  );
}

/** Cinematic hero modelled on nexusluma.com: space/planet backdrop, giant image-filled word,
 *  centred heavy headline with cyan gradient line, glowing pill CTAs, and clean scroll parallax. */
function Hero({ isAffiliate }: { isAffiliate: boolean }) {
  const [imgOk, setImgOk] = useState(true);
  const bg = useParallax<HTMLDivElement>(0.35);
  const word = useParallax<HTMLDivElement>(0.18);
  const cards = useParallax<HTMLDivElement>(-0.06);
  const heroBg = imgOk ? `url("${BRAND.heroImageUrl}")` : 'none';
  return (
    <section className="relative -mt-16 overflow-hidden md:-mt-[76px]" aria-labelledby="hero-title">
      <div className="absolute inset-0 -z-10 bg-night" aria-hidden>
        <div ref={bg} className="parallax absolute inset-x-0 -top-[10%] h-[120%]">
          <div className="absolute inset-0 bg-stars opacity-80" />
          {imgOk && <img src={BRAND.heroImageUrl} alt="" className="absolute inset-0 h-full w-full object-cover object-[center_30%] opacity-90" decoding="async" onError={() => setImgOk(false)} />}
          {!imgOk && <div className="planet top-[30%]" />}
        </div>
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_30%,rgba(4,6,12,.55)_75%)]" />
        <div className="absolute inset-x-0 bottom-0 h-[45%] bg-gradient-to-b from-transparent via-night/80 to-night" />
      </div>

      <div className="container-site relative pt-24 text-center sm:pt-28 md:pt-32">
        <div ref={word} className="parallax pointer-events-none select-none" aria-hidden>
          <span className="block bg-cover bg-center bg-clip-text font-display text-[23vw] font-black leading-[0.82] tracking-[-0.06em] text-transparent sm:text-[16vw] xl:text-[12.5rem]"
            style={{ backgroundImage: `${heroBg === 'none' ? '' : `${heroBg}, `}linear-gradient(180deg, #ffffff 0%, #A9D6EA 45%, #2F66EA 100%)`, WebkitTextStroke: '1px rgba(169,214,234,.18)' }}>
            Partner
          </span>
        </div>
        <p className="eyebrow relative mt-6 sm:mt-8">Done-for-you digital products · Affiliate marketplace</p>
        <h1 id="hero-title" className="display relative mx-auto mt-5 max-w-6xl text-[2.4rem] sm:text-[3.4rem] lg:text-[4.2rem] xl:text-[4.75rem]">
          <span className="block">We Handle the Product.</span>
          <span className="gradient-text block pb-1">You Earn the Commission.</span>
        </h1>
        <p className="relative mx-auto mt-6 max-w-2xl text-base leading-relaxed text-white/75 sm:text-lg md:text-xl">
          We build and curate digital products, create the sales experience, and handle customer fulfillment. You choose the offers that fit your audience, share your unique referral links, and earn commissions on qualifying sales.
        </p>
        <div className="relative mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row">
          <Link to="/marketplace" className="btn-primary w-full px-8 py-3.5 text-base sm:w-auto">Explore Affiliate Offers</Link>
          {isAffiliate
            ? <Link to="/dashboard" className="btn-secondary w-full px-8 py-3.5 text-base sm:w-auto">Go to My Dashboard</Link>
            : <Link to="/affiliate/signup" className="btn-secondary w-full px-8 py-3.5 text-base sm:w-auto">Become an Affiliate</Link>}
        </div>
        <ul className="relative mt-7 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-sm font-semibold text-white/80" aria-label="One affiliate account. Multiple digital products. One place to grow.">
          {['One affiliate account', 'Multiple digital products', 'One place to grow'].map((t) => (
            <li key={t} className="flex items-center gap-2"><Icon name="check" className="h-4 w-4 text-white" />{t}</li>
          ))}
        </ul>
        <div ref={cards} className="parallax relative mt-16 pb-16 sm:mt-20 md:pb-24">
          <HeroOrbit />
        </div>
      </div>
    </section>
  );
}
