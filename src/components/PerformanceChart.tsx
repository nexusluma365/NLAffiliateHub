import { useMemo, useState } from 'react';
import { formatMoney } from '../lib/format';
import type { DashboardStats } from '../lib/types';
import { groupSeries, type Granularity } from '../pages/dashboard/hooks';

// Affiliate performance over time (single series → no legend). Same visual language as the rest of the
// dashboard: one validated hue (#4F86F7) on the dark surface, rounded bar ends anchored to the baseline,
// recessive grid, hover/focus tooltip, and a table view so values never depend on reading the chart.

type Metric = 'clicks' | 'orders' | 'commission_cents';
const METRICS: { id: Metric; label: string }[] = [
  { id: 'clicks', label: 'Clicks' },
  { id: 'orders', label: 'Sales' },
  { id: 'commission_cents', label: 'Commission' },
];
const RANGES: { id: Granularity; label: string; take: number }[] = [
  { id: 'daily', label: 'Daily', take: 30 },
  { id: 'weekly', label: 'Weekly', take: 12 },
  { id: 'monthly', label: 'Monthly', take: 12 },
];
const W = 720;
const H = 220;
const PAD = { top: 12, right: 8, bottom: 28, left: 56 };
const BAR = '#4F86F7';

function niceMax(v: number, money: boolean) {
  if (v <= 0) return money ? 1000 : 4;
  const p = 10 ** Math.floor(Math.log10(v));
  return Math.ceil(v / p / 2) * 2 * p;
}

export function PerformanceChart({ daily, title = 'Performance', currency = 'usd' }: { daily: DashboardStats['daily']; title?: string; currency?: string }) {
  const [metric, setMetric] = useState<Metric>('clicks');
  const [range, setRange] = useState<Granularity>('daily');
  const [active, setActive] = useState<number | null>(null);
  const [table, setTable] = useState(false);

  const buckets = useMemo(() => {
    const take = RANGES.find((r) => r.id === range)!.take;
    return groupSeries(daily, range).slice(-take);
  }, [daily, range]);
  const money = metric === 'commission_cents';
  const fmt = (v: number) => (money ? formatMoney(v, currency) : v.toLocaleString('en-US'));
  const values = buckets.map((b) => b[metric]);
  const max = niceMax(Math.max(0, ...values), money);
  const total = values.reduce((a, v) => a + v, 0);
  const n = Math.max(buckets.length, 1);
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const step = plotW / n;
  const barW = Math.max(3, Math.min(40, step - (n > 20 ? 3 : 8)));
  const y = (v: number) => PAD.top + plotH - (v / max) * plotH;
  const labelEvery = Math.ceil(n / 8);
  const metricLabel = METRICS.find((m) => m.id === metric)!.label;

  return (
    <figure className="card p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <figcaption>
          <span className="block font-semibold text-white">{title}</span>
          <span className="text-sm text-mist">{metricLabel} · {RANGES.find((r) => r.id === range)!.label.toLowerCase()} · {fmt(total)} in this period</span>
        </figcaption>
        <div className="flex flex-wrap gap-2">
          <div className="flex rounded-xl border border-line p-0.5" role="group" aria-label="Metric">
            {METRICS.map((m) => (
              <button key={m.id} type="button" className={`rounded-lg px-3 py-1 text-xs font-semibold ${metric === m.id ? 'bg-accent/25 text-white' : 'text-mist hover:text-white'}`} aria-pressed={metric === m.id} onClick={() => setMetric(m.id)}>{m.label}</button>
            ))}
          </div>
          <div className="flex rounded-xl border border-line p-0.5" role="group" aria-label="Period">
            {RANGES.map((r) => (
              <button key={r.id} type="button" className={`rounded-lg px-3 py-1 text-xs font-semibold ${range === r.id ? 'bg-accent/25 text-white' : 'text-mist hover:text-white'}`} aria-pressed={range === r.id} onClick={() => setRange(r.id)}>{r.label}</button>
            ))}
          </div>
          <button type="button" className="btn-ghost btn-sm" onClick={() => setTable((t) => !t)} aria-pressed={table}>{table ? 'Chart' : 'Table'}</button>
        </div>
      </div>

      {table ? (
        <div className="table-wrap max-h-80 overflow-y-auto">
          <table className="table">
            <thead><tr><th scope="col">Period</th><th scope="col">Clicks</th><th scope="col">Unique</th><th scope="col">Sales</th><th scope="col">Commission</th></tr></thead>
            <tbody className="divide-y divide-line">
              {[...buckets].reverse().map((b) => <tr key={b.key}><td>{b.label}</td><td>{b.clicks}</td><td>{b.unique_clicks}</td><td>{b.orders}</td><td>{formatMoney(b.commission_cents, currency)}</td></tr>)}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="relative">
          <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={`${metricLabel} per period, ${fmt(total)} in total. Use "Table" for exact values.`}>
            {[0, 0.5, 1].map((f) => (
              <g key={f}>
                <line className="chart-grid" x1={PAD.left} x2={W - PAD.right} y1={y(max * f)} y2={y(max * f)} stroke="rgba(255,255,255,0.08)" strokeWidth={1} />
                <text className="chart-label" x={PAD.left - 8} y={y(max * f)} dy="0.32em" textAnchor="end" fontSize="11" fill="rgba(200,212,235,0.7)">{money ? formatMoney(max * f, currency).replace(/\.00$/, '') : Math.round(max * f)}</text>
              </g>
            ))}
            {buckets.map((b, i) => {
              const v = b[metric];
              const x = PAD.left + i * step + (step - barW) / 2;
              const top = y(v);
              const h = PAD.top + plotH - top;
              const r = Math.min(4, h / 2, barW / 2);
              return (
                <g key={b.key} tabIndex={0} role="graphics-symbol" aria-label={`${b.label}: ${fmt(v)}`}
                  onMouseEnter={() => setActive(i)} onMouseLeave={() => setActive(null)} onFocus={() => setActive(i)} onBlur={() => setActive(null)} className="outline-none">
                  <rect className={active === i ? 'chart-hover' : undefined} x={PAD.left + i * step} y={PAD.top} width={step} height={plotH} fill={active === i ? 'rgba(255,255,255,0.04)' : 'transparent'} />
                  {h > 0.5 && (
                    <path fill={BAR} opacity={active === null || active === i ? 1 : 0.55}
                      d={`M${x},${PAD.top + plotH} V${top + r} Q${x},${top} ${x + r},${top} H${x + barW - r} Q${x + barW},${top} ${x + barW},${top + r} V${PAD.top + plotH} Z`} />
                  )}
                  {(i % labelEvery === 0 || i === n - 1) && (
                    <text className="chart-label" x={PAD.left + i * step + step / 2} y={H - 8} textAnchor="middle" fontSize="11" fill="rgba(200,212,235,0.7)">{b.label}</text>
                  )}
                </g>
              );
            })}
            <line className="chart-axis" x1={PAD.left} x2={W - PAD.right} y1={PAD.top + plotH} y2={PAD.top + plotH} stroke="rgba(255,255,255,0.2)" strokeWidth={1} />
          </svg>
          {active !== null && buckets[active] && (
            <div className={`pointer-events-none absolute -translate-y-full whitespace-nowrap rounded-lg border border-line bg-deep px-3 py-2 text-xs shadow-xl ${active >= n - 2 ? '-translate-x-full' : active <= 1 ? '' : '-translate-x-1/2'}`}
              style={{ left: `${((PAD.left + active * step + step / 2) / W) * 100}%`, top: `${(Math.max(y(buckets[active][metric]), PAD.top + 20) / H) * 100}%` }}>
              <div className="text-mist">{buckets[active].label}</div>
              <div className="font-semibold text-white">{buckets[active].clicks} clicks · {buckets[active].orders} sales</div>
              <div className="text-mist">{formatMoney(buckets[active].commission_cents, currency)} commission</div>
            </div>
          )}
        </div>
      )}
    </figure>
  );
}
