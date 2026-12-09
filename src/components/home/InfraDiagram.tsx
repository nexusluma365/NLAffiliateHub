// Lightweight SVG system diagram: product → sales funnel → checkout → commission tracking.
// Animated dashed connectors (CSS only, disabled under prefers-reduced-motion). Hover/focus
// on a node highlights it and explains that stage.
import { useState } from 'react';
import { Icon, type IconName } from '../icons';

const NODES: { id: string; label: string; detail: string; icon: IconName; x: number; y: number }[] = [
  { id: 'product', label: 'Digital product', detail: 'Sourced, licensed and branded by Nexus Luma.', icon: 'box', x: 90, y: 70 },
  { id: 'funnel', label: 'Sales funnel', detail: 'A dedicated offer page for every product.', icon: 'layers', x: 330, y: 70 },
  { id: 'checkout', label: 'Customer checkout', detail: 'Secure Stripe payment and instant digital delivery.', icon: 'cart', x: 330, y: 250 },
  { id: 'tracking', label: 'Commission tracking', detail: 'Clicks, sales and commissions recorded automatically.', icon: 'chart', x: 90, y: 250 },
];
const EDGES: [number, number][] = [[0, 1], [1, 2], [2, 3]];

export function InfraDiagram() {
  const [active, setActive] = useState('funnel');
  const current = NODES.find((n) => n.id === active)!;
  return (
    <div className="glass rounded-3xl p-4 sm:p-6">
      <div className="relative">
      <svg viewBox="0 0 420 320" className="h-auto w-full" role="img" aria-labelledby="infra-title infra-desc">
        <title id="infra-title">How the Nexus Luma infrastructure connects</title>
        <desc id="infra-desc">A digital product feeds a sales funnel, which leads to customer checkout, which is recorded by commission tracking for the affiliate.</desc>
        <defs>
          <linearGradient id="edge" x1="0" x2="1"><stop offset="0" stopColor="#327DFF" /><stop offset="1" stopColor="#69B7FF" /></linearGradient>
        </defs>
        {EDGES.map(([a, b]) => {
          const A = NODES[a];
          const B = NODES[b];
          return (
            <g key={`${a}-${b}`}>
              <line x1={A.x} y1={A.y} x2={B.x} y2={B.y} stroke="rgba(105,183,255,.15)" strokeWidth="6" strokeLinecap="round" />
              <line x1={A.x} y1={A.y} x2={B.x} y2={B.y} stroke="url(#edge)" strokeWidth="2" strokeDasharray="6 14" className="animate-dash" strokeLinecap="round" />
            </g>
          );
        })}
        <circle cx="210" cy="160" r="38" fill="rgba(50,125,255,.12)" stroke="rgba(105,183,255,.35)" />
        <text x="210" y="156" textAnchor="middle" fill="#fff" fontSize="11" fontWeight="600" letterSpacing="2">YOU</text>
        <text x="210" y="172" textAnchor="middle" fill="#A7B4CB" fontSize="9">promote</text>
      </svg>
      {NODES.map((n) => (
        <button key={n.id} type="button" onMouseEnter={() => setActive(n.id)} onFocus={() => setActive(n.id)} onClick={() => setActive(n.id)}
          aria-pressed={active === n.id}
          className={`absolute flex -translate-x-1/2 -translate-y-1/2 items-center gap-2 whitespace-nowrap rounded-full border px-2.5 py-2 text-[11px] font-semibold backdrop-blur transition sm:px-3.5 sm:text-xs ${active === n.id ? 'border-glow/60 bg-accent/30 text-white shadow-glow' : 'border-line bg-deep/90 text-mist hover:text-white'}`}
          style={{ left: `${(n.x / 420) * 100}%`, top: `${(n.y / 320) * 100}%` }}>
          <Icon name={n.icon} className="h-4 w-4 text-white" />
          {n.label}
        </button>
      ))}
      </div>
      <p className="mt-2 min-h-[2.5rem] text-center text-sm text-mist" aria-live="polite"><span className="font-semibold text-white">{current.label}:</span> {current.detail}</p>
    </div>
  );
}
