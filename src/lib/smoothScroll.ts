import Lenis from 'lenis';
import 'lenis/dist/lenis.css';

// One frame loop drives everything that moves with scroll: Lenis eases wheel/trackpad input,
// then every registered frame callback (parallax) runs in the SAME frame with the same scroll
// value, so layers can never lag a frame behind the page (the cause of parallax jitter).
// Touch keeps native momentum scrolling; reduced-motion users get plain native scrolling.

type FrameFn = (scrollY: number) => void;
const frameFns = new Set<FrameFn>();
let lenis: Lenis | null = null;
let rafId = 0;
let started = false;
let fallbackQueued = false;

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function runFrameFns() {
  const y = window.scrollY;
  for (const fn of frameFns) fn(y);
}

function loop(time: number) {
  lenis?.raf(time);
  runFrameFns();
  rafId = requestAnimationFrame(loop);
}

// Without Lenis (reduced motion), update on native scroll, batched to one frame.
function onNativeScroll() {
  if (fallbackQueued) return;
  fallbackQueued = true;
  requestAnimationFrame(() => {
    fallbackQueued = false;
    runFrameFns();
  });
}

export function startSmoothScroll() {
  if (started || typeof window === 'undefined') return;
  started = true;
  if (reducedMotion()) {
    window.addEventListener('scroll', onNativeScroll, { passive: true });
    window.addEventListener('resize', onNativeScroll, { passive: true });
    return;
  }
  lenis = new Lenis({
    lerp: 0.085, // lower = silkier glide; 0.08–0.1 feels premium without feeling floaty
    smoothWheel: true,
    syncTouch: false, // keep the OS's native touch momentum
    wheelMultiplier: 1,
    allowNestedScroll: true, // inner scroll areas (drawers, tables, dialogs) scroll normally
    anchors: false, // hash links are handled by ScrollManager
  });
  rafId = requestAnimationFrame(loop);
}

export function stopSmoothScroll() {
  cancelAnimationFrame(rafId);
  lenis?.destroy();
  lenis = null;
  started = false;
  window.removeEventListener('scroll', onNativeScroll);
  window.removeEventListener('resize', onNativeScroll);
}

/** Run fn every frame with the current scroll position. Returns an unsubscribe function. */
export function onScrollFrame(fn: FrameFn): () => void {
  frameFns.add(fn);
  fn(window.scrollY);
  return () => frameFns.delete(fn);
}

export function scrollToTop(opts: { smooth?: boolean } = {}) {
  if (lenis) lenis.scrollTo(0, { immediate: !opts.smooth, force: true });
  else window.scrollTo({ top: 0, behavior: opts.smooth && !reducedMotion() ? 'smooth' : 'auto' });
}

export function scrollToElement(el: HTMLElement) {
  const margin = parseFloat(getComputedStyle(el).scrollMarginTop) || 0;
  if (lenis) lenis.scrollTo(el, { offset: -margin, duration: 1.1, force: true });
  else el.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth' });
}

/** Freeze page scrolling (e.g. while a drawer is open). */
export function lockScroll(locked: boolean) {
  document.body.style.overflow = locked ? 'hidden' : '';
  if (lenis) (locked ? lenis.stop() : lenis.start());
}
