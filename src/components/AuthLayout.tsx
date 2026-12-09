import { Suspense } from 'react';
import { Link, Outlet } from 'react-router-dom';
import { Icon } from './icons';
import { Logo, Spinner } from './ui';

/** Light, distraction-free layout for sign in / sign up / password pages (matches the dashboards). */
export function AuthLayout() {
  return (
    <div className="theme-light flex min-h-screen flex-col">
      <header className="app-header sticky top-0 z-40 border-b border-line">
        <div className="mx-auto flex h-16 w-full max-w-6xl items-center justify-between px-4 sm:px-6">
          <Link to="/" aria-label="Nexus Luma home"><Logo /></Link>
          <Link to="/marketplace" className="btn-ghost btn-sm"><Icon name="grid" className="h-4 w-4" />Browse products</Link>
        </div>
      </header>
      <main id="main" className="relative flex-1">
        <div className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-96 bg-[radial-gradient(ellipse_at_top,rgba(47,102,234,0.10),transparent_65%)]" aria-hidden />
        <Suspense fallback={<div className="mx-auto max-w-md px-4 py-16"><Spinner /></div>}><Outlet /></Suspense>
      </main>
      <footer className="py-6 text-center text-xs text-mist">
        <Link to="/terms" className="hover:underline">Terms</Link> · <Link to="/privacy" className="hover:underline">Privacy</Link> · <Link to="/contact" className="hover:underline">Help</Link>
      </footer>
    </div>
  );
}
