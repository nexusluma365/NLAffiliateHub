import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { COMMISSION_STATUS_LABELS, type CommissionUiStatus } from '../../shared/commissionStatus';
import { BRAND } from '../lib/brand';
import { Icon } from './icons';

/* ------------------------------------------------------------------ Alerts */
export function Alert({ kind = 'info', children }: { kind?: 'info' | 'error' | 'success' | 'warning'; children: ReactNode }) {
  const styles = {
    info: 'border-glow/25 bg-glow/[0.07] text-[#CFE6FF]',
    error: 'border-red-400/30 bg-red-500/10 text-red-100',
    success: 'border-emerald-400/30 bg-emerald-500/10 text-emerald-100',
    warning: 'border-amber-400/30 bg-amber-500/10 text-amber-100',
  }[kind];
  const icon = { info: 'info', error: 'alert', success: 'check', warning: 'alert' } as const;
  return (
    <div role={kind === 'error' ? 'alert' : 'status'} className={`flex gap-3 rounded-xl border px-4 py-3 text-sm ${styles}`}>
      <Icon name={icon[kind]} className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/* --------------------------------------------------------------- Loading */
export function Spinner({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="flex items-center gap-3 py-10 text-sm text-mist" role="status">
      <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/15 border-t-glow" aria-hidden />
      {label}
    </div>
  );
}

export function Skeleton({ className = '' }: { className?: string }) {
  return (
    <div className={`relative overflow-hidden rounded-lg bg-white/[0.06] ${className}`} aria-hidden>
      <div className="absolute inset-0 -translate-x-full animate-shimmer bg-gradient-to-r from-transparent via-white/[0.07] to-transparent" />
    </div>
  );
}

export function CardSkeleton() {
  return (
    <div className="card space-y-3" aria-hidden>
      <Skeleton className="aspect-[16/10] w-full rounded-xl" />
      <Skeleton className="h-3 w-20" />
      <Skeleton className="h-5 w-3/4" />
      <Skeleton className="h-3 w-full" />
      <Skeleton className="h-10 w-full rounded-full" />
    </div>
  );
}

/* ----------------------------------------------------------------- Stats */
export function Stat({ label, value, hint, icon }: { label: string; value: ReactNode; hint?: ReactNode; icon?: Parameters<typeof Icon>[0]['name'] }) {
  return (
    <div className="card relative overflow-hidden">
      <div className="pointer-events-none absolute -right-10 -top-10 h-28 w-28 rounded-full bg-accent/10 blur-2xl" aria-hidden />
      <div className="flex items-center justify-between gap-2">
        <div className="text-xs font-medium uppercase tracking-wider text-mist">{label}</div>
        {icon && <Icon name={icon} className="h-4 w-4 text-white" />}
      </div>
      <div className="mt-2 font-display text-2xl font-semibold text-white">{value}</div>
      {hint && <div className="mt-1 text-xs text-mist">{hint}</div>}
    </div>
  );
}

/* ---------------------------------------------------------------- Badges */
type Tone = 'slate' | 'green' | 'amber' | 'red' | 'indigo' | 'sky';
export function Badge({ children, tone = 'slate' }: { children: ReactNode; tone?: Tone }) {
  const t = {
    slate: 'border-white/10 bg-white/5 text-mist',
    green: 'border-emerald-400/25 bg-emerald-400/10 text-emerald-200',
    amber: 'border-amber-400/25 bg-amber-400/10 text-amber-200',
    red: 'border-red-400/25 bg-red-400/10 text-red-200',
    indigo: 'border-accent/40 bg-accent/15 text-[#B9D4FF]',
    sky: 'border-glow/30 bg-glow/10 text-[#CFE6FF]',
  }[tone];
  return <span className={`inline-flex items-center whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider ${t}`}>{children}</span>;
}

const STATUS_TONE: Record<string, Tone> = {
  published: 'green', active: 'green', paid: 'green', fulfilled: 'green', confirmed: 'green', verified: 'green', processed: 'green', provisioned: 'green',
  draft: 'slate', archived: 'slate', ignored: 'slate', not_started: 'slate',
  ready_for_review: 'sky', approved: 'sky', scheduled: 'indigo', submitted: 'sky', verifying: 'sky', open: 'amber', resolved: 'green', critical: 'red', warning: 'amber', info: 'sky', complete: 'green', incomplete: 'amber',
  pending: 'amber', partially_refunded: 'amber', campaign_conflict: 'amber', received: 'amber', unmatched: 'amber', paused: 'amber',
  refunded: 'red', reversed: 'red', revoked: 'red', failed: 'red', suspended: 'red', rejected: 'red', disputed: 'red',
  processing: 'indigo', creating: 'slate', canceled: 'slate', removed: 'slate', expired: 'slate', click: 'sky', not_eligible: 'slate',
  charged_back: 'red', won: 'green', lost: 'red', manual: 'slate', stripe_connect: 'indigo', none: 'amber',
};
export function StatusBadge({ status }: { status: string }) {
  return <Badge tone={STATUS_TONE[status] ?? 'slate'}>{status.replace(/_/g, ' ')}</Badge>;
}
export function CommissionBadge({ status }: { status: CommissionUiStatus }) {
  return (
    <span title={COMMISSION_STATUS_LABELS[status]}>
      <StatusBadge status={status} />
    </span>
  );
}

/* ---------------------------------------------------------------- Toasts */
interface ToastItem { id: number; kind: 'success' | 'error' | 'info'; text: string }
const ToastCtx = createContext<(kind: ToastItem['kind'], text: string) => void>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const push = useCallback((kind: ToastItem['kind'], text: string) => {
    const id = Date.now() + Math.random();
    setItems((x) => [...x.slice(-2), { id, kind, text }]);
    setTimeout(() => setItems((x) => x.filter((t) => t.id !== id)), 3500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-4 z-[100] flex flex-col items-center gap-2 px-4" aria-live="polite" aria-atomic="false">
        {items.map((t) => (
          <div key={t.id} role="status" className={`pointer-events-auto flex animate-toastIn items-center gap-2 rounded-full border px-4 py-2.5 text-sm shadow-glow backdrop-blur-xl ${t.kind === 'error' ? 'border-red-400/30 bg-red-950/80 text-red-100' : 'border-glow/30 bg-deep/90 text-white'}`}>
            <Icon name={t.kind === 'error' ? 'alert' : 'check'} className="h-4 w-4 text-white" />
            {t.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

/* ------------------------------------------------------------ Copy button */
export function CopyButton({ text, label = 'Copy', copiedLabel = 'Copied', className = 'btn-secondary btn-sm', toastText }: { text: string; label?: string; copiedLabel?: string; className?: string; toastText?: string }) {
  const [copied, setCopied] = useState(false);
  const toast = useToast();
  return (
    <button
      type="button"
      className={className}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          toast('success', toastText ?? 'Copied to clipboard');
          setTimeout(() => setCopied(false), 2000);
        } catch {
          window.prompt('Copy this text:', text);
        }
      }}
    >
      <Icon name={copied ? 'check' : 'copy'} className="h-4 w-4" />
      <span aria-live="polite">{copied ? copiedLabel : label}</span>
    </button>
  );
}

/* ---------------------------------------------------------------- Fields */
export function Field({ label, htmlFor, error, hint, children }: { label: string; htmlFor: string; error?: string; hint?: string; children: ReactNode }) {
  return (
    <div>
      <label className="label" htmlFor={htmlFor}>{label}</label>
      {children}
      {hint && !error && <p className="mt-1.5 text-xs text-mist" id={`${htmlFor}-hint`}>{hint}</p>}
      {error && (
        <p className="mt-1.5 flex items-center gap-1.5 text-xs text-red-300" id={`${htmlFor}-error`} role="alert">
          <Icon name="alert" className="h-3.5 w-3.5" />
          {error}
        </p>
      )}
    </div>
  );
}

export function PasswordInput(props: React.InputHTMLAttributes<HTMLInputElement>) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <input {...props} type={show ? 'text' : 'password'} className="input pr-12" />
      <button type="button" onClick={() => setShow((s) => !s)} className="absolute inset-y-0 right-1 my-1 flex w-10 items-center justify-center rounded-lg text-mist hover:text-white" aria-label={show ? 'Hide password' : 'Show password'} aria-pressed={show}>
        <Icon name={show ? 'eyeOff' : 'eye'} className="h-4 w-4" />
      </button>
    </div>
  );
}

/* ------------------------------------------------------------ Pagination */
export function Pagination({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <nav className="mt-8 flex flex-wrap items-center justify-between gap-3 text-sm" aria-label="Pagination">
      <span className="text-mist">Page {page} of {pages} · {total} result{total === 1 ? '' : 's'}</span>
      <div className="flex gap-2">
        <button className="btn-secondary btn-sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</button>
        <button className="btn-secondary btn-sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</button>
      </div>
    </nav>
  );
}

export function Unavailable({ children }: { children: ReactNode }) {
  return <span className="text-sm font-normal italic text-mist">{children}</span>;
}

export function PageHeader({ title, eyebrow, description, children }: { title: string; eyebrow?: string; description?: ReactNode; children?: ReactNode }) {
  return (
    <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {eyebrow && <p className="eyebrow mb-2">{eyebrow}</p>}
        <h1 className="h1">{title}</h1>
        {description && <p className="mt-2 max-w-2xl text-sm text-mist">{description}</p>}
      </div>
      {children && <div className="flex flex-wrap gap-2">{children}</div>}
    </div>
  );
}

export function EmptyState({ icon = 'box', title, children, action }: { icon?: Parameters<typeof Icon>[0]['name']; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="card flex flex-col items-center px-6 py-12 text-center">
      <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-glow/20 bg-accent/10"><Icon name={icon} className="h-6 w-6 text-white" /></div>
      <h2 className="h2">{title}</h2>
      {children && <p className="mt-2 max-w-md text-sm text-mist">{children}</p>}
      {action && <div className="mt-6">{action}</div>}
    </div>
  );
}

/* ------------------------------------------------------------------ Tabs */
export function Tabs({ tabs, initial }: { tabs: { id: string; label: string; content: ReactNode; count?: number }[]; initial?: string }) {
  const [active, setActive] = useState(initial ?? tabs[0]?.id);
  const base = useId();
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKey = (e: React.KeyboardEvent, i: number) => {
    const dir = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!dir) return;
    const next = (i + dir + tabs.length) % tabs.length;
    setActive(tabs[next].id);
    refs.current[next]?.focus();
  };
  return (
    <div>
      <div role="tablist" className="flex gap-1 overflow-x-auto rounded-full border border-line bg-white/[0.03] p-1">
        {tabs.map((t, i) => (
          <button key={t.id} ref={(el) => (refs.current[i] = el)} role="tab" id={`${base}-${t.id}`} aria-selected={active === t.id} aria-controls={`${base}-${t.id}-panel`} tabIndex={active === t.id ? 0 : -1}
            onClick={() => setActive(t.id)} onKeyDown={(e) => onKey(e, i)}
            className={`min-h-[40px] shrink-0 rounded-full px-4 text-sm font-medium transition ${active === t.id ? 'bg-accent text-white shadow-glow' : 'text-mist hover:text-white'}`}>
            {t.label}{t.count != null && <span className="ml-1.5 text-xs opacity-70">{t.count}</span>}
          </button>
        ))}
      </div>
      {tabs.map((t) => (
        <div key={t.id} role="tabpanel" id={`${base}-${t.id}-panel`} aria-labelledby={`${base}-${t.id}`} hidden={active !== t.id} className="pt-5">
          {t.content}
        </div>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------- Accordion */
export function Accordion({ items }: { items: { q: string; a: ReactNode }[] }) {
  const [open, setOpen] = useState<number | null>(0);
  const base = useId();
  return (
    <div className="divide-y divide-line rounded-2xl border border-line bg-white/[0.02]">
      {items.map((it, i) => {
        const isOpen = open === i;
        return (
          <div key={i}>
            <h3>
              <button className="flex w-full items-center justify-between gap-4 px-5 py-5 text-left text-base font-medium text-white transition hover:text-glow md:px-6"
                aria-expanded={isOpen} aria-controls={`${base}-${i}`} id={`${base}-${i}-btn`} onClick={() => setOpen(isOpen ? null : i)}>
                {it.q}
                <Icon name="plus" className={`h-5 w-5 shrink-0 text-white transition-transform duration-300 ${isOpen ? 'rotate-45' : ''}`} />
              </button>
            </h3>
            <div id={`${base}-${i}`} role="region" aria-labelledby={`${base}-${i}-btn`} className={`grid transition-[grid-template-rows] duration-300 ease-out ${isOpen ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'}`}>
              <div className="overflow-hidden">
                <div className="px-5 pb-5 text-sm leading-relaxed text-mist md:px-6">{it.a}</div>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/* --------------------------------------------------------------- Reveal */
export function Reveal({ children, className = '', delay = 0, as: Tag = 'div' }: { children: ReactNode; className?: string; delay?: number; as?: 'div' | 'li' | 'section' }) {
  const ref = useRef<HTMLElement | null>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return setVisible(true);
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setVisible(true); io.disconnect(); } }, { rootMargin: '0px 0px -10% 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return (
    <Tag ref={ref as never} className={`reveal ${visible ? 'is-visible' : ''} ${className}`} style={{ transitionDelay: `${delay}ms` }}>
      {children}
    </Tag>
  );
}

/* ----------------------------------------------------------------- Logo */
function LogoMark() {
  return (
    <svg viewBox="0 0 40 40" className="h-9 w-9 text-white" aria-hidden>
      <defs><linearGradient id="nl-g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#FF9A3D" /><stop offset="1" stopColor="#2F66EA" /></linearGradient></defs>
      <circle cx="20" cy="20" r="13" fill="none" stroke="url(#nl-g)" strokeWidth="2.4" />
      <path d="M14 27V13l12 14V13" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Brand logo image (from nexusluma.com by default) with an SVG fallback, plus the letter-spaced wordmark. */
export function Logo({ compact = false }: { compact?: boolean }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className="inline-flex items-center gap-3">
      {failed ? <LogoMark /> : <img src={BRAND.logoUrl} alt="" width={36} height={36} className="h-9 w-9 object-contain" onError={() => setFailed(true)} decoding="async" />}
      {!compact && <span className="font-display text-[15px] font-semibold tracking-[0.24em] text-white/90">NEXUS LUMA</span>}
    </span>
  );
}
