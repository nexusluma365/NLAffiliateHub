import { useEffect, useRef } from 'react';
import { onScrollFrame } from './smoothScroll';

// Parallax layers move in the same frame as the (Lenis-smoothed) scroll, from cached positions:
// no layout reads while scrolling, only a compositor-friendly transform write when the value changes.
// Disabled under prefers-reduced-motion and on small touch-only screens (battery + jank).
type Layer = { el: HTMLElement; speed: number; centre: number; last: number };
const layers = new Set<Layer>();
let unsubscribe: (() => void) | null = null;
let resizeObs: ResizeObserver | null = null;

function measure() {
  const y = window.scrollY;
  for (const l of layers) {
    // Measure the untransformed parent so our own transform never feeds back into the maths.
    const r = (l.el.parentElement ?? l.el).getBoundingClientRect();
    l.centre = r.top + y + r.height / 2;
  }
}

function frame(scrollY: number) {
  const vh = window.innerHeight;
  for (const l of layers) {
    const offset = l.centre - scrollY - vh / 2;
    if (Math.abs(offset) > vh * 1.5) continue; // well off-screen: skip work
    const py = Math.round(-offset * l.speed * 100) / 100;
    if (py === l.last) continue;
    l.last = py;
    l.el.style.transform = `translate3d(0, ${py}px, 0)`;
  }
}

function enabled() {
  if (typeof window === 'undefined') return false;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
  return !window.matchMedia('(hover: none) and (max-width: 640px)').matches;
}

function bind() {
  if (unsubscribe) return;
  window.addEventListener('resize', measure, { passive: true });
  window.addEventListener('load', measure);
  // Page height changes (images, fonts, lazy routes) move the layers' anchors: re-measure.
  resizeObs = new ResizeObserver(() => measure());
  resizeObs.observe(document.body);
  unsubscribe = onScrollFrame(frame);
}

function unbind() {
  window.removeEventListener('resize', measure);
  window.removeEventListener('load', measure);
  resizeObs?.disconnect();
  resizeObs = null;
  unsubscribe?.();
  unsubscribe = null;
}

/** Attach to an element with class "parallax". speed 0.1–0.4 reads as subtle depth. */
export function useParallax<T extends HTMLElement>(speed: number) {
  const ref = useRef<T>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled()) return;
    const layer: Layer = { el, speed, centre: 0, last: NaN };
    layers.add(layer);
    bind();
    measure();
    frame(window.scrollY);
    return () => {
      layers.delete(layer);
      el.style.removeProperty('transform');
      if (!layers.size) unbind();
    };
  }, [speed]);
  return ref;
}
