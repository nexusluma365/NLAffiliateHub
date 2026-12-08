// Product ecosystem: premium category cards floating at different depths above the planet
// horizon. Pure CSS transforms; pointer parallax on fine pointers only, disabled for reduced motion.
import { useEffect, useRef } from 'react';
import { Icon, type IconName } from '../icons';

type Card = { label: string; title: string; icon: IconName; x: string; y: string; xs: string; ys: string; z: number; depth: number; mobile: boolean };
const CARDS: Card[] = [
  { label: 'Business', title: 'Launch & Scale', icon: 'chart', x: '0%', y: '34%', xs: '2%', ys: '4%', z: 40, depth: 1.2, mobile: true },
  { label: 'Artificial Intelligence', title: 'AI Workflows', icon: 'sparkle', x: '16%', y: '2%', xs: '52%', ys: '0%', z: 110, depth: 2.2, mobile: true },
  { label: 'Personal Finance', title: 'Money Systems', icon: 'wallet', x: '33%', y: '46%', xs: '4%', ys: '52%', z: 70, depth: 1.6, mobile: true },
  { label: 'Real Estate', title: 'Property Playbook', icon: 'home', x: '50%', y: '8%', xs: '52%', ys: '48%', z: 150, depth: 2.6, mobile: true },
  { label: 'Marketing', title: 'Audience Growth', icon: 'megaphone', x: '66%', y: '42%', xs: '0', ys: '0', z: 90, depth: 1.9, mobile: false },
  { label: 'Digital Skills', title: 'Skill Accelerator', icon: 'layers', x: '82%', y: '10%', xs: '0', ys: '0', z: 30, depth: 1.1, mobile: false },
];

export function HeroOrbit() {
  const stage = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || !window.matchMedia('(pointer: fine) and (min-width: 1024px)').matches) return;
    // Ease toward the pointer every frame (time-based, so it is equally smooth at 60/120Hz),
    // and stop the loop once settled. Rotation and card offsets share these values, so they
    // always move together instead of one easing while the other snaps.
    let raf = 0;
    let last = 0;
    const cur = { x: 0, y: 0 };
    const target = { x: 0, y: 0 };
    const step = (t: number) => {
      const dt = last ? Math.min(t - last, 64) : 16;
      last = t;
      const k = 1 - Math.exp(-dt / 140); // ~140ms time constant
      cur.x += (target.x - cur.x) * k;
      cur.y += (target.y - cur.y) * k;
      el.style.setProperty('--mx', cur.x.toFixed(4));
      el.style.setProperty('--my', cur.y.toFixed(4));
      if (Math.abs(target.x - cur.x) > 0.0005 || Math.abs(target.y - cur.y) > 0.0005) raf = requestAnimationFrame(step);
      else { raf = 0; last = 0; }
    };
    const onMove = (e: PointerEvent) => {
      target.x = e.clientX / window.innerWidth - 0.5;
      target.y = e.clientY / window.innerHeight - 0.5;
      if (!raf) raf = requestAnimationFrame(step);
    };
    const onLeave = () => {
      target.x = 0;
      target.y = 0;
      if (!raf) raf = requestAnimationFrame(step);
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    document.documentElement.addEventListener('pointerleave', onLeave);
    return () => {
      window.removeEventListener('pointermove', onMove);
      document.documentElement.removeEventListener('pointerleave', onLeave);
      cancelAnimationFrame(raf);
    };
  }, []);

  return (
    <div ref={stage} className="relative mx-auto aspect-[5/4] w-full max-w-6xl [perspective:1600px] sm:aspect-[21/8]" style={{ ['--mx' as string]: 0, ['--my' as string]: 0 }} aria-hidden>
      <div className="preserve-3d absolute inset-0 will-change-transform [transform:rotateX(calc(var(--my)*-8deg))_rotateY(calc(var(--mx)*10deg))]">
        {CARDS.map((c, i) => (
          <div key={c.label}
            className={`preserve-3d absolute left-[var(--xs)] top-[var(--ys)] w-[46%] sm:left-[var(--x)] sm:top-[var(--y)] sm:w-[18%] ${c.mobile ? '' : 'hidden sm:block'}`}
            style={{ ['--x' as string]: c.x, ['--y' as string]: c.y, ['--xs' as string]: c.xs, ['--ys' as string]: c.ys,
              transform: `translateZ(${c.z}px) translate3d(calc(var(--mx) * ${c.depth * 26}px), calc(var(--my) * ${c.depth * 18}px), 0)` }}>
            <div className="animate-drift" style={{ animationDelay: `${i * -1.3}s`, animationDuration: `${8 + i * 0.8}s` }}>
              <div className="relative overflow-hidden rounded-2xl border border-white/[0.12] bg-gradient-to-b from-white/[0.10] to-white/[0.02] p-3.5 shadow-[0_30px_60px_-30px_rgba(0,0,0,.9),0_0_40px_-12px_rgba(47,102,234,.55)] backdrop-blur-xl sm:p-4">
                <div className="pointer-events-none absolute -right-8 -top-8 h-20 w-20 rounded-full bg-accent/40 blur-2xl" />
                <div className="relative flex items-center justify-between gap-2">
                  <span className="truncate text-[9px] font-bold uppercase tracking-[0.2em] text-sky sm:text-[10px]">{c.label}</span>
                  <Icon name={c.icon} className="h-4 w-4 shrink-0 text-white/85" />
                </div>
                <div className="relative mt-5 aspect-[16/7] rounded-lg bg-[radial-gradient(circle_at_30%_30%,rgba(159,208,234,.35),transparent_60%),linear-gradient(135deg,#13254a,#070b16)] ring-1 ring-inset ring-white/10" />
                <div className="relative mt-3 font-display text-sm font-semibold tracking-[-0.02em] text-white sm:text-[15px]">{c.title}</div>
                <div className="relative mt-2 flex items-center justify-between">
                  <span className="h-1.5 w-12 rounded-full bg-white/25" />
                  <span className="rounded-full bg-accent/30 px-2 py-0.5 text-[9px] font-semibold text-sky">Promote</span>
                </div>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
