import { useMemo, useState } from 'react';
import { formatMoney } from '../lib/format';

// Commissions earned per week (single series → no legend). Bars: one validated hue (#4F86F7 on the
// dark surface), 4px rounded data-ends anchored to the baseline, a gap between bars, recessive grid,
// per-bar hover/focus tooltip, and a table view so values are never available by color alone.

export interface ChartPoint { date: string; cents: number }

const WEEKS = 12;
const W = 720;
const H = 220;
const PAD = { top: 12, right: 8, bottom: 28, left: 56 };
const BAR = '#4F86F7';

function startOfWeek(d: Date) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); // Monday
  return x;
}

function niceMax(v: number) {
  if (v <= 0) return 1000;
  const p = 10 ** Math.floor(Math.log10(v));
  return Math.ceil(v / p / 2) * 2 * p;
}

export function CommissionsChart({ points, currency = 'usd' }: { points: ChartPoint[]; currency?: string }) {
  const [active, setActive] = useState<number | null>(null);
  const [table, setTable] = useState(false);

  const buckets = useMemo(() => {
    const first = startOfWeek(new Date());
    first.setDate(first.getDate() - 7 * (WEEKS - 1));
    const list = Array.from({ length: WEEKS }, (_, i) => {
      const start = new Date(first);
      start.setDate(first.getDate() + i * 7);
      return { start, cents: 0, count: 0 };
    });
    for (const p of points) {
      const idx = Math.floor((startOfWeek(new Date(p.date)).getTime() - first.getTime()) / (7 * 86_400_000));
      if (idx >= 0 && idx < WEEKS) {
        list[idx].cents += p.cents;
        list[idx].count++;
      }
    }
    return list;
  }, [points]);

  const max = niceMax(Math.max(...buckets.map((b) => b.cents)));
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const step = plotW / WEEKS;
  const barW = Math.min(40, step - 8);
  const y = (c: number) => PAD.top + plotH - (c / max) * plotH;
  const label = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const total = buckets.reduce((a, b) => a + b.cents, 0);

  return (
    <figure className="card p-5">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <figcaption>
          <span className="block font-semibold text-white">Commissions over time</span>
          <span className="text-sm text-mist">Earned per week, last {WEEKS} weeks · excludes reversed · {formatMoney(total, currency)} total</span>
        </figcaption>
        <button type="button" className="btn-ghost btn-sm" onClick={() => setTable((t) => !t)} aria-pressed={table}>{table ? 'Show chart' : 'View as table'}</button>
      </div>

      {table ? (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th scope="col">Week of</th><th scope="col">Commissions</th><th scope="col">Amount</th></tr></thead>
            <tbody className="divide-y divide-line">
              {buckets.map((b) => <tr key={b.start.toISOString()}><td>{label(b.start)}</td><td>{b.count}</td><td>{formatMoney(b.cents, currency)}</td></tr>)}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="relative">
          <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={`Weekly commissions for the last ${WEEKS} weeks, ${formatMoney(total, currency)} in total. Use "View as table" for exact values.`}>
            {[0, 0.5, 1].map((f) => (
              <g key={f}>
                <line x1={PAD.left} x2={W - PAD.right} y1={y(max * f)} y2={y(max * f)} stroke="rgba(255,255,255,0.08)" strokeWidth={1} />
                <text x={PAD.left - 8} y={y(max * f)} dy="0.32em" textAnchor="end" fontSize="11" fill="rgba(200,212,235,0.7)">{formatMoney(max * f, currency).replace(/\.00$/, '')}</text>
              </g>
            ))}
            {buckets.map((b, i) => {
              const x = PAD.left + i * step + (step - barW) / 2;
              const top = y(b.cents);
              const h = PAD.top + plotH - top;
              const r = Math.min(4, h / 2, barW / 2);
              return (
                <g key={i} tabIndex={0} role="graphics-symbol" aria-label={`Week of ${label(b.start)}: ${formatMoney(b.cents, currency)}`}
                  onMouseEnter={() => setActive(i)} onMouseLeave={() => setActive(null)} onFocus={() => setActive(i)} onBlur={() => setActive(null)} className="outline-none">
                  <rect x={PAD.left + i * step} y={PAD.top} width={step} height={plotH} fill={active === i ? 'rgba(255,255,255,0.04)' : 'transparent'} />
                  {h > 0.5 && (
                    <path fill={BAR} opacity={active === null || active === i ? 1 : 0.55}
                      d={`M${x},${PAD.top + plotH} V${top + r} Q${x},${top} ${x + r},${top} H${x + barW - r} Q${x + barW},${top} ${x + barW},${top + r} V${PAD.top + plotH} Z`} />
                  )}
                  {(i % 2 === 0 || i === WEEKS - 1) && (
                    <text x={PAD.left + i * step + step / 2} y={H - 8} textAnchor="middle" fontSize="11" fill="rgba(200,212,235,0.7)">{label(b.start)}</text>
                  )}
                </g>
              );
            })}
            <line x1={PAD.left} x2={W - PAD.right} y1={PAD.top + plotH} y2={PAD.top + plotH} stroke="rgba(255,255,255,0.2)" strokeWidth={1} />
          </svg>
          {active !== null && (
            <div className={`pointer-events-none absolute -translate-y-full whitespace-nowrap rounded-lg border border-line bg-deep px-3 py-2 text-xs shadow-xl ${active >= WEEKS - 2 ? '-translate-x-full' : active <= 1 ? '' : '-translate-x-1/2'}`}
              style={{ left: `${((PAD.left + active * step + step / 2) / W) * 100}%`, top: `${(Math.max(y(buckets[active].cents), PAD.top + 20) / H) * 100}%` }}>
              <div className="text-mist">Week of {label(buckets[active].start)}</div>
              <div className="font-semibold text-white">{formatMoney(buckets[active].cents, currency)}</div>
              <div className="text-mist">{buckets[active].count} commission{buckets[active].count === 1 ? '' : 's'}</div>
            </div>
          )}
        </div>
      )}
    </figure>
  );
}
