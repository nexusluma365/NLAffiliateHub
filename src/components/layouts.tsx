import { Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, NavLink, Navigate, Outlet, useLocation } from 'react-router-dom';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useSeo } from '../lib/seo';
import { Icon, type IconName } from './icons';
import { Alert, Logo, Spinner, useToast } from './ui';
import { NotificationBell } from './NotificationBell';
import { useAffiliateLiveChannel } from '../lib/live';
import { lockScroll, scrollToElement, scrollToTop } from '../lib/smoothScroll';

/* ------------------------------------------------------------ helpers */
export function ScrollManager() {
  const { pathname, hash } = useLocation();
  useEffect(() => {
    if (hash) {
      let tries = 0;
      const tick = () => {
        const el = document.getElementById(decodeURIComponent(hash.slice(1)));
        if (el) scrollToElement(el);
        else if (tries++ < 20) setTimeout(tick, 50);
      };
      tick();
    } else {
      scrollToTop();
    }
  }, [pathname, hash]);
  return null;
}

function useScrolled(threshold = 12) {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > threshold);
    on();
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, [threshold]);
  return scrolled;
}

/** Accessible slide-in drawer: Escape closes, focus moves in and is restored, body scroll locked. */
function Drawer({ open, onClose, label, children, hideAt = 'lg:hidden' }: { open: boolean; onClose: () => void; label: string; children: ReactNode; hideAt?: string }) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    lockScroll(true);
    panel.current?.querySelector<HTMLElement>('a,button')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'Tab' && panel.current) {
        const f = panel.current.querySelectorAll<HTMLElement>('a,button,input,select');
        const first = f[0];
        const last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      lockScroll(false);
      document.removeEventListener('keydown', onKey);
      prev?.focus();
    };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className={`fixed inset-0 z-[60] ${hideAt}`} role="dialog" aria-modal="true" aria-label={label}>
      <div className="absolute inset-0 bg-night/70 backdrop-blur-sm" onClick={onClose} aria-hidden />
      <div ref={panel} className="absolute inset-y-0 right-0 flex w-[min(22rem,88vw)] flex-col gap-1 overflow-y-auto border-l border-line bg-deep p-5 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <Logo />
          <button className="btn-ghost h-11 w-11 p-0" onClick={onClose} aria-label="Close menu"><Icon name="x" /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

const drawerLink = ({ isActive }: { isActive: boolean }) =>
  `flex min-h-[48px] items-center gap-3 rounded-xl px-4 text-base ${isActive ? 'bg-accent/15 font-semibold text-white' : 'text-mist hover:bg-white/5 hover:text-white'}`;

/* ------------------------------------------------------------- Public */
const PUBLIC_LINKS: { to: string; label: string }[] = [
  { to: '/', label: 'Home' },
  { to: '/marketplace', label: 'Marketplace' },
  { to: '/#how-it-works', label: 'How It Works' },
  { to: '/#why', label: 'Why Partner With Us' },
  { to: '/#faq', label: 'FAQ' },
];
const AFFILIATE_LINKS: { to: string; label: string }[] = [
  { to: '/dashboard', label: 'Dashboard' },
  { to: '/dashboard/my-products', label: 'My Products' },
  { to: '/dashboard/earnings', label: 'Sales & Earnings' },
  { to: '/dashboard/settings', label: 'Account Settings' },
];

function isActive(to: string, pathname: string, hash: string) {
  const [p, h] = to.split('#');
  if (h) return pathname === p && hash === `#${h}`;
  if (p === '/') return pathname === '/' && !hash;
  if (p === '/dashboard') return pathname === '/dashboard';
  return pathname === p || pathname.startsWith(`${p}/`);
}

export function PublicLayout() {
  const { session, profile, affiliate, signOut } = useAuth();
  const { pathname, hash } = useLocation();
  const scrolled = useScrolled();
  const [open, setOpen] = useState(false);
  const overHero = pathname === '/' && !scrolled;
  const links = affiliate ? AFFILIATE_LINKS : PUBLIC_LINKS;
  useEffect(() => setOpen(false), [pathname, hash]);

  return (
    <div className="flex min-h-screen flex-col">
      <a href="#main" className="sr-only z-[70] rounded-md bg-accent px-3 py-2 focus:not-sr-only focus:fixed focus:left-3 focus:top-3">Skip to content</a>
      <header className={`sticky top-0 z-50 transition-[background-color,border-color,backdrop-filter] duration-300 ${overHero ? 'border-b border-white/[0.06] bg-ink/40 backdrop-blur-md' : 'border-b border-white/[0.07] bg-ink/85 backdrop-blur-xl'}`}>
        <div className="container-site flex h-16 items-center justify-between gap-4 md:h-[76px]">
          <Link to="/" aria-label="Nexus Luma home" className="shrink-0"><Logo /></Link>
          <nav className="hidden items-center gap-1 xl:flex" aria-label="Main">
            {links.map((l) => {
              const active = isActive(l.to, pathname, hash);
              return (
                <Link key={l.to + l.label} to={l.to} aria-current={active ? 'page' : undefined}
                  className={`relative rounded-full px-3.5 py-2 text-sm transition ${active ? 'text-white' : 'text-mist hover:text-white'}`}>
                  {l.label}
                  {active && <span className="absolute inset-x-3.5 -bottom-0.5 h-px bg-gradient-to-r from-transparent via-glow to-transparent" aria-hidden />}
                </Link>
              );
            })}
            {profile?.role === 'admin' && <Link to="/admin" className="rounded-full px-3.5 py-2 text-sm text-mist hover:text-white">Admin</Link>}
          </nav>
          <div className="hidden items-center gap-2 xl:flex">
            {session ? (
              <button className="btn-ghost" onClick={() => void signOut()}>Sign out</button>
            ) : (
              <>
                <Link to="/affiliate/login" className="btn-ghost">Log In</Link>
                <Link to="/affiliate/signup" className="btn-primary btn-caps">Become an Affiliate</Link>
              </>
            )}
          </div>
          <button className="btn-ghost h-11 w-11 p-0 xl:hidden" onClick={() => setOpen(true)} aria-label="Open menu" aria-expanded={open}><Icon name="menu" /></button>
        </div>
      </header>

      <Drawer open={open} onClose={() => setOpen(false)} label="Site menu" hideAt="xl:hidden">
        {links.map((l) => (
          <Link key={l.to + l.label} to={l.to} className={drawerLink({ isActive: isActive(l.to, pathname, hash) })} aria-current={isActive(l.to, pathname, hash) ? 'page' : undefined}>{l.label}</Link>
        ))}
        {profile?.role === 'admin' && <Link to="/admin" className={drawerLink({ isActive: false })}>Admin</Link>}
        <div className="mt-auto grid gap-2 pt-6">
          {session ? (
            <button className="btn-secondary" onClick={() => void signOut()}>Sign out</button>
          ) : (
            <>
              <Link to="/affiliate/signup" className="btn-primary">Become an Affiliate</Link>
              <Link to="/affiliate/login" className="btn-secondary">Log In</Link>
            </>
          )}
        </div>
      </Drawer>

      <main id="main" className="flex-1">
        <Suspense fallback={<div className="container-site"><Spinner /></div>}><Outlet /></Suspense>
      </main>

      <footer className="border-t border-line bg-deep/40">
        <div className="container-site grid gap-10 py-14 md:grid-cols-4">
          <div className="md:col-span-2">
            <Logo />
            <p className="mt-4 max-w-sm text-sm text-mist">We handle the product. You earn the commission. A curated marketplace of digital products with sales pages, checkout, delivery and tracking built in.</p>
          </div>
          <nav aria-label="Footer: marketplace" className="space-y-2 text-sm">
            <p className="eyebrow mb-3">Marketplace</p>
            <Link className="block text-mist hover:text-white" to="/marketplace">Browse offers</Link>
            <Link className="block text-mist hover:text-white" to="/#how-it-works">How it works</Link>
            <Link className="block text-mist hover:text-white" to="/#faq">FAQ</Link>
            <Link className="block text-mist hover:text-white" to="/affiliate/signup">Become an affiliate</Link>
          </nav>
          <nav aria-label="Footer: legal" className="space-y-2 text-sm">
            <p className="eyebrow mb-3">Company</p>
            <Link className="block text-mist hover:text-white" to="/terms">Terms</Link>
            <Link className="block text-mist hover:text-white" to="/privacy">Privacy</Link>
            <Link className="block text-mist hover:text-white" to="/affiliate-agreement">Affiliate Agreement</Link>
            <Link className="block text-mist hover:text-white" to="/refund-policy">Refund Policy</Link>
            <Link className="block text-mist hover:text-white" to="/contact">Contact</Link>
          </nav>
        </div>
        <div className="container-site border-t border-line py-6 text-xs text-mist">© {new Date().getFullYear()} Nexus Luma LLC. Earnings are not guaranteed and depend on individual effort and results.</div>
      </footer>
    </div>
  );
}

/** Content wrapper for public pages that are not the full-bleed homepage. */
export function PublicPage({ children, narrow = false }: { children: ReactNode; narrow?: boolean }) {
  return (
    <div className="relative">
      <div className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[420px] bg-[radial-gradient(ellipse_at_top,rgba(50,125,255,0.18),transparent_65%)]" aria-hidden />
      <div className={`container-site py-12 md:py-16 ${narrow ? 'max-w-3xl' : ''}`}>{children}</div>
    </div>
  );
}

/** Layout route that gives standard pages the padded public frame. */
export function PublicFrame() {
  return <PublicPage><Outlet /></PublicPage>;
}

/* ------------------------------------------------------------- Guards */
/** Client-side guard for UX only — the server and RLS enforce authorization independently. */
export function RequireRole({ role }: { role: 'affiliate' | 'admin' }) {
  const { loading, session, profile, affiliate } = useAuth();
  const loc = useLocation();
  if (loading) return <div className="container-site"><Spinner /></div>;
  if (!session) return <Navigate to={role === 'admin' ? '/admin/login' : `/affiliate/login?next=${encodeURIComponent(loc.pathname + loc.search)}`} replace />;
  if (role === 'admin' && profile?.role !== 'admin') return <Navigate to="/admin/login" replace />;
  if (role === 'affiliate' && !affiliate) return <Blocked text="This account is not registered as an affiliate." />;
  return <Outlet />;
}

function Blocked({ text }: { text: string }) {
  return (
    <div className="mx-auto max-w-lg space-y-4 p-8">
      <Alert kind="warning">{text}</Alert>
      <Link className="btn-secondary" to="/contact">Contact support</Link>
    </div>
  );
}

/* ------------------------------------------------------- App shell (shared) */
interface NavItem { to: string; label: string; icon: IconName; end?: boolean; /** extra path prefixes that belong to this item */ match?: string[] }

function navActive(n: NavItem, pathname: string) {
  const hit = (p: string) => pathname === p || pathname.startsWith(`${p}/`);
  if (n.match?.some(hit)) return true;
  return n.end ? pathname === n.to : hit(n.to);
}

function AppShell({ nav, title, badge, children, footer, headerExtra }: { nav: NavItem[]; title: string; badge?: string; children: ReactNode; footer?: ReactNode; headerExtra?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const { pathname } = useLocation();
  const { profile, signOut } = useAuth();
  useEffect(() => setOpen(false), [pathname]);
  useSeo({ title, noindex: true });
  const sideLink = (isActive: boolean) =>
    `group flex min-h-[44px] items-center gap-3 rounded-xl px-3 text-sm transition ${isActive ? 'bg-gradient-to-r from-accent/25 to-transparent font-semibold text-white shadow-[inset_2px_0_0_#69B7FF]' : 'text-mist hover:bg-white/5 hover:text-white'}`;
  const links = (
    <>
      {nav.map((n) => (
        <NavLink key={n.to} to={n.to} end={n.end} className={() => sideLink(navActive(n, pathname))} aria-current={navActive(n, pathname) ? 'page' : undefined}>
          <Icon name={n.icon} className="h-[18px] w-[18px]" />
          {n.label}
        </NavLink>
      ))}
    </>
  );
  return (
    <div className="theme-light min-h-screen lg:grid lg:grid-cols-[16rem_1fr]">
      <a href="#main" className="sr-only z-[70] rounded-md bg-accent px-3 py-2 focus:not-sr-only focus:fixed focus:left-3 focus:top-3">Skip to content</a>
      <aside className="app-sidebar sticky top-0 hidden h-screen flex-col border-r border-line bg-deep/60 p-4 backdrop-blur-xl lg:flex">
        <Link to="/" className="mb-2 px-2 py-3" aria-label="Nexus Luma home"><Logo /></Link>
        {badge && <span className="mb-4 ml-3 w-fit rounded-full border border-glow/30 bg-glow/10 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.2em] text-glow">{badge}</span>}
        <nav className="flex flex-1 flex-col gap-1" aria-label={`${badge ?? 'App'} navigation`}>{links}</nav>
        {footer}
      </aside>
      <div className="min-w-0">
        <header className="app-header sticky top-0 z-40 flex h-16 items-center justify-between gap-3 border-b border-line bg-night/80 px-4 backdrop-blur-xl sm:px-6 lg:px-8">
          <Link to="/" className="lg:hidden" aria-label="Nexus Luma home"><Logo compact /></Link>
          <div className="hidden text-sm text-mist lg:block">{badge ?? ''}</div>
          <div className="flex items-center gap-2">
            {headerExtra}
            <span className="hidden max-w-[14rem] truncate text-sm text-mist sm:inline">{profile?.full_name || profile?.email}</span>
            <button className="btn-ghost hidden sm:inline-flex" onClick={() => void signOut()}><Icon name="logout" className="h-4 w-4" />Sign out</button>
            <button className="btn-ghost h-11 w-11 p-0 lg:hidden" onClick={() => setOpen(true)} aria-label="Open navigation" aria-expanded={open}><Icon name="menu" /></button>
          </div>
        </header>
        <Drawer open={open} onClose={() => setOpen(false)} label="Navigation">
          {nav.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end} className={() => drawerLink({ isActive: navActive(n, pathname) })} aria-current={navActive(n, pathname) ? 'page' : undefined}><Icon name={n.icon} className="h-5 w-5" />{n.label}</NavLink>
          ))}
          <div className="mt-auto pt-6"><button className="btn-secondary w-full" onClick={() => void signOut()}>Sign out</button></div>
        </Drawer>
        <main id="main" className="relative px-4 py-8 sm:px-6 lg:px-10 lg:py-10">
          <div className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-80 bg-[radial-gradient(ellipse_at_top_left,rgba(50,125,255,0.14),transparent_60%)]" aria-hidden />
          <div className="mx-auto max-w-7xl"><Suspense fallback={<Spinner />}>{children}</Suspense></div>
        </main>
      </div>
    </div>
  );
}

/* --------------------------------------------------- Affiliate dashboard */
type OnboardStatus = 'ready' | 'pending_approval' | 'email_unverified' | 'suspended';

/** Runs idempotent onboarding (activation, product chosen before signup) once per dashboard visit. */
function useOnboarding() {
  const { affiliate, refresh } = useAuth();
  const [status, setStatus] = useState<OnboardStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ran = useRef(false);
  const run = async () => {
    setError(null);
    try {
      const res = await api<{ status: OnboardStatus }>('/api/affiliate/onboard', { body: {} });
      setStatus(res.status);
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  useEffect(() => {
    if (ran.current || !affiliate) return;
    ran.current = true;
    void run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [affiliate?.id]);
  return { status, error, retry: run };
}

// Affiliates get exactly four tabs. Product details (/dashboard/product/:id) belong to My Products.
const AFFILIATE_NAV: NavItem[] = [
  { to: '/dashboard', label: 'Dashboard', icon: 'home', end: true },
  { to: '/dashboard/my-products', label: 'My Products', icon: 'link', match: ['/dashboard/product'] },
  { to: '/dashboard/earnings', label: 'Sales & Earnings', icon: 'wallet' },
  { to: '/dashboard/settings', label: 'Account Settings', icon: 'user' },
];

export function DashboardLayout() {
  const { affiliate, profile } = useAuth();
  const { status, error, retry } = useOnboarding();
  const nav = profile?.role === 'admin' ? [...AFFILIATE_NAV, { to: '/admin', label: 'Admin', icon: 'shield' as const }] : AFFILIATE_NAV;
  const toast = useToast();
  // Live updates: new sales, commission changes and notifications appear without a page refresh.
  useAffiliateLiveChannel(affiliate?.id, (n) => toast('success', n.title));
  return (
    <AppShell nav={nav} title="Affiliate dashboard" badge="Affiliate" headerExtra={affiliate ? <NotificationBell /> : undefined}>
      <div className="mb-6 space-y-3 empty:hidden">
        {error && <Alert kind="error">{error} <button className="font-semibold underline" onClick={() => void retry()}>Retry</button></Alert>}
        {status === 'email_unverified' && <Alert kind="warning">Please verify your email address using the link we sent you, then refresh this page.</Alert>}
        {(status === 'pending_approval' || (!status && affiliate?.status === 'pending')) && (
          <Alert kind="info">Your affiliate application is under review. You can choose products and get your tracking links as soon as you are approved — we'll email you.</Alert>
        )}
        {(status === 'suspended' || affiliate?.status === 'suspended') && <Alert kind="error">Your affiliate account is not active, so your links do not earn commissions. Contact support for details.</Alert>}
      </div>
      <Outlet />
    </AppShell>
  );
}

/* -------------------------------------------------------------- Admin */
// Admin sidebar: seven groups. Pages inside a group are reached through the tab bar at the top.
interface AdminGroup extends NavItem { tabs?: { to: string; label: string }[] }
const ADMIN_GROUPS: AdminGroup[] = [
  { to: '/admin', label: 'Overview', icon: 'home', end: true, match: ['/admin/analytics'],
    tabs: [{ to: '/admin', label: 'Overview' }, { to: '/admin/analytics', label: 'Analytics' }] },
  { to: '/admin/products', label: 'Products', icon: 'box' },
  { to: '/admin/affiliates', label: 'Affiliates', icon: 'users' },
  { to: '/admin/orders', label: 'Sales & Orders', icon: 'cart', match: ['/admin/customers'],
    tabs: [{ to: '/admin/orders', label: 'Orders' }, { to: '/admin/customers', label: 'Customers' }] },
  { to: '/admin/commissions', label: 'Commissions & Payouts', icon: 'wallet', match: ['/admin/payouts'],
    tabs: [{ to: '/admin/commissions', label: 'Commissions' }, { to: '/admin/payouts', label: 'Payouts' }] },
  { to: '/admin/sales-pages', label: 'Sales Pages', icon: 'grid' },
  { to: '/admin/settings', label: 'Settings', icon: 'settings', match: ['/admin/integrations', '/admin/health', '/admin/audit-logs'],
    tabs: [{ to: '/admin/settings', label: 'Program' }, { to: '/admin/integrations', label: 'Integrations' }, { to: '/admin/health', label: 'System Health' }, { to: '/admin/audit-logs', label: 'Audit Logs' }] },
];

function SectionTabs() {
  const { pathname } = useLocation();
  const group = ADMIN_GROUPS.find((g) => g.tabs && navActive(g, pathname));
  if (!group?.tabs) return null;
  return (
    <nav aria-label={`${group.label} sections`} className="mb-6 flex gap-1 overflow-x-auto border-b border-line">
      {group.tabs.map((t) => {
        const active = pathname === t.to;
        return (
          <Link key={t.to} to={t.to} aria-current={active ? 'page' : undefined}
            className={`-mb-px whitespace-nowrap border-b-2 px-4 py-2.5 text-sm transition ${active ? 'border-glow font-semibold text-white' : 'border-transparent text-mist hover:text-white'}`}>
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}

export function AdminLayout() {
  return (
    <AppShell nav={ADMIN_GROUPS} title="Admin" badge="Admin">
      <SectionTabs />
      <Outlet />
    </AppShell>
  );
}
