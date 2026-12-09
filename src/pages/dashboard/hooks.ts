// Affiliate dashboard data. Every number comes from real database records (RLS limits each affiliate
// to their own rows); nothing here is calculated from client-side assumptions about money.
import { useCallback, useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { supabase } from '../../lib/supabase';
import { notifyLiveChange, useLiveRefresh } from '../../lib/live';
import type { CommissionRow, DashboardStats, Enrollment, PayoutRow, ProductRow, ProgramSettings } from '../../lib/types';

/** Aggregated clicks, orders, commissions and daily series from affiliate_dashboard_stats(). Live. */
export function useStats(days = 90) {
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const load = useCallback(async () => {
    const { data, error: e } = await supabase.rpc('affiliate_dashboard_stats', { p_days: days });
    if (e) {
      setError('Your statistics could not be loaded. They will refresh automatically.');
      return;
    }
    setError(null);
    setStats(data as DashboardStats);
    setUpdatedAt(new Date());
  }, [days]);
  useEffect(() => void load(), [load]);
  useLiveRefresh(load);
  return { stats, error, updatedAt, reload: load };
}

export function useCommissions() {
  const [rows, setRows] = useState<CommissionRow[] | null>(null);
  const load = useCallback(async () => {
    const { data } = await supabase.from('commissions').select('*, products(name)').order('created_at', { ascending: false }).limit(1000);
    setRows((data as CommissionRow[]) ?? []);
  }, []);
  useEffect(() => void load(), [load]);
  useLiveRefresh(load);
  return { rows, reload: load };
}

export function usePayouts() {
  const [rows, setRows] = useState<PayoutRow[] | null>(null);
  const load = useCallback(async () => {
    const { data } = await supabase.from('payouts').select('*').order('created_at', { ascending: false }).limit(200);
    setRows((data as PayoutRow[]) ?? []);
  }, []);
  useEffect(() => void load(), [load]);
  useLiveRefresh(load);
  return rows;
}

export function useProgramSettings() {
  const [settings, setSettings] = useState<ProgramSettings | null>(null);
  useEffect(() => {
    supabase.from('program_settings').select('*').maybeSingle().then(({ data }) => setSettings((data as ProgramSettings) ?? null));
  }, []);
  return settings;
}

export type SelectionRow = Enrollment & {
  products: Pick<ProductRow, 'id' | 'name' | 'slug' | 'image_url' | 'price_cents' | 'currency' | 'commission_type' | 'commission_value' | 'status' | 'short_description' | 'sales_page_url'> | null;
};

/** The affiliate's product selections (active first). Live. */
export function useSelections() {
  const [rows, setRows] = useState<SelectionRow[] | null>(null);
  const load = useCallback(async () => {
    const { data } = await supabase
      .from('affiliate_products')
      .select('*, products(id, name, slug, image_url, price_cents, currency, commission_type, commission_value, status, short_description, sales_page_url)')
      .order('selected_at', { ascending: false });
    setRows((data as SelectionRow[]) ?? []);
  }, []);
  useEffect(() => void load(), [load]);
  useLiveRefresh(load);
  const active = rows?.filter((r) => r.enrollment_status === 'active') ?? null;
  return { rows, active, reload: load };
}

export async function selectProduct(productId: string, replaceProductId?: string) {
  const r = await api<{ enrollment: Enrollment }>('/api/affiliate/products/select', { body: { productId, ...(replaceProductId ? { replaceProductId } : {}) } });
  notifyLiveChange();
  return r.enrollment;
}

export async function removeProduct(productId: string) {
  const r = await api<{ removed: boolean }>('/api/affiliate/products/remove', { body: { productId } });
  notifyLiveChange();
  return r;
}

export function sumBy(rows: CommissionRow[], status?: CommissionRow['status'] | CommissionRow['status'][]) {
  const set = status ? (Array.isArray(status) ? status : [status]) : null;
  return rows.filter((r) => !set || set.includes(r.status)).reduce((a, r) => a + r.amount_cents, 0);
}

export function conversionRate(orders: number, uniqueClicks: number): string {
  if (!uniqueClicks) return '—';
  return `${((orders / uniqueClicks) * 100).toFixed(orders / uniqueClicks < 0.1 ? 1 : 0)}%`;
}

export interface ActivityItem { id: string; kind: 'click' | 'sale' | 'approved' | 'reversed' | 'payout'; product: string | null; productId: string | null; text: string; date: string; amountCents: number | null; currency: string; status: string }

/** Recent activity merged from real records: clicks (live), confirmed sales, approvals, reversals, payouts. */
export function buildActivity(stats: DashboardStats | null, commissions: CommissionRow[] | null, payouts: PayoutRow[] | null): ActivityItem[] | null {
  if (!stats || !commissions || !payouts) return null;
  const items: ActivityItem[] = [
    ...stats.recent_clicks.map((c) => ({
      id: `k-${c.id}`, kind: 'click' as const, product: c.product_name, productId: c.product_id,
      text: `${c.is_unique ? 'New visitor' : 'Repeat visit'}${c.referrer_host ? ` from ${c.referrer_host}` : ''} · ${c.device}`,
      date: c.created_at, amountCents: null, currency: 'usd', status: c.eligible ? 'click' : 'not_eligible',
    })),
    ...commissions.slice(0, 30).flatMap((c) => {
      const name = c.products?.name ?? 'Product';
      const out: ActivityItem[] = [{ id: `s-${c.id}`, kind: 'sale', product: name, productId: c.product_id, text: 'Purchase confirmed by Stripe', date: c.created_at, amountCents: c.original_amount_cents, currency: c.currency, status: 'pending' }];
      if (c.approved_at) out.push({ id: `a-${c.id}`, kind: 'approved', product: name, productId: c.product_id, text: 'Commission approved', date: c.approved_at, amountCents: c.amount_cents, currency: c.currency, status: 'approved' });
      if (c.reversed_at) out.push({ id: `r-${c.id}`, kind: 'reversed', product: name, productId: c.product_id, text: 'Commission reversed (refund or chargeback)', date: c.reversed_at, amountCents: c.original_amount_cents, currency: c.currency, status: 'reversed' });
      return out;
    }),
    ...payouts.slice(0, 20).map((p) => ({
      id: `p-${p.id}`, kind: 'payout' as const, product: null, productId: null,
      text: p.status === 'paid' ? 'Payout sent' : p.status === 'processing' ? 'Payout processing' : `Payout ${p.status}`,
      date: p.paid_at ?? p.created_at, amountCents: p.amount_cents, currency: p.currency, status: p.status === 'paid' ? 'paid' : p.status === 'processing' ? 'scheduled' : p.status,
    })),
  ];
  items.sort((a, b) => b.date.localeCompare(a.date));
  return items.slice(0, 15);
}

export type Granularity = 'daily' | 'weekly' | 'monthly';

/** Groups the daily series into weeks (Monday start) or months for the charts. */
export function groupSeries(daily: DashboardStats['daily'], g: Granularity) {
  if (g === 'daily') return daily.map((d) => ({ key: d.day, label: d.day.slice(5), ...d }));
  const map = new Map<string, { key: string; label: string; clicks: number; unique_clicks: number; orders: number; commission_cents: number }>();
  for (const d of daily) {
    const date = new Date(`${d.day}T00:00:00Z`);
    let key: string;
    let label: string;
    if (g === 'weekly') {
      const monday = new Date(date);
      monday.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
      key = monday.toISOString().slice(0, 10);
      label = `wk ${key.slice(5)}`;
    } else {
      key = d.day.slice(0, 7);
      label = new Date(`${key}-01T00:00:00Z`).toLocaleString('en-US', { month: 'short', year: '2-digit', timeZone: 'UTC' });
    }
    const b = map.get(key) ?? { key, label, clicks: 0, unique_clicks: 0, orders: 0, commission_cents: 0 };
    b.clicks += d.clicks;
    b.unique_clicks += d.unique_clicks;
    b.orders += d.orders;
    b.commission_cents += d.commission_cents;
    map.set(key, b);
  }
  return [...map.values()];
}
