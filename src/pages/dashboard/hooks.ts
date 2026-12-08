import { useCallback, useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { supabase } from '../../lib/supabase';
import { useLiveRefresh } from '../../lib/live';
import type { CommissionRow, SaleRow } from '../../lib/types';

export function useCommissions() {
  const [rows, setRows] = useState<CommissionRow[] | null>(null);
  const [syncedAt, setSyncedAt] = useState<string | null>(null);
  const load = useCallback(async () => {
    const [{ data }, { data: state }] = await Promise.all([
      supabase.from('commission_snapshots').select('*, products(name, commission_type, commission_value)').order('last_synced_at', { ascending: false }).limit(1000),
      supabase.from('sync_state').select('last_synced_at').eq('key', 'rewardful_commissions').maybeSingle(),
    ]);
    setRows((data as CommissionRow[]) ?? []);
    setSyncedAt((state?.last_synced_at as string) ?? null);
  }, []);
  useEffect(() => void load(), [load]);
  useLiveRefresh(load);
  return { rows, syncedAt, reload: load };
}

/** The affiliate's attributed sales, including "sale detected" entries awaiting Rewardful. Live. */
export function useSales(productId?: string) {
  const [rows, setRows] = useState<SaleRow[] | null>(null);
  const load = useCallback(async () => {
    let q = supabase.from('referral_attributions')
      .select('id, order_id, product_id, attribution_status, attribution_source, sale_amount_cents, currency, created_at, confirmed_at, products(name)')
      .order('created_at', { ascending: false }).limit(1000);
    if (productId) q = q.eq('product_id', productId);
    const { data } = await q;
    setRows((data as unknown as SaleRow[]) ?? []);
  }, [productId]);
  useEffect(() => void load(), [load]);
  useLiveRefresh(load);
  return rows;
}

export const SALE_LABEL: Record<SaleRow['attribution_status'], string> = {
  submitted: 'Sale detected — commission verification pending',
  confirmed: 'Sale confirmed by Rewardful',
  unmatched: 'Sale under review',
  reversed: 'Sale refunded',
};

/** Date a commission is reported under: when Rewardful created it, falling back to later timestamps. */
export const commissionDate = (c: CommissionRow) => c.provider_created_at ?? c.due_at ?? c.paid_at ?? c.last_synced_at;

export interface LinkStats { token: string; visitors: number | null; leads: number | null; conversions: number | null }

export function useRewardfulRefresh(onDone?: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [links, setLinks] = useState<LinkStats[] | null>(null);
  const [refreshedAt, setRefreshedAt] = useState<string | null>(null);
  const refresh = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ links: LinkStats[]; syncedAt: string }>('/api/affiliate/sync', { body: {} });
      setLinks(r.links);
      setRefreshedAt(r.syncedAt);
      onDone?.();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, links, refreshedAt, refresh };
}

export async function openRewardfulPortal() {
  const { url } = await api<{ url: string }>('/api/affiliate/portal', { body: {} });
  window.location.assign(url); // single-use SSO link, valid ~1 minute
}

export function sumBy(rows: CommissionRow[], status?: CommissionRow['status'] | CommissionRow['status'][]) {
  const set = status ? (Array.isArray(status) ? status : [status]) : null;
  return rows.filter((r) => !set || set.includes(r.status)).reduce((a, r) => a + r.amount_cents, 0);
}

export interface ActivityItem { id: string; product: string; productId: string | null; type: string; date: string | null; amountCents: number | null; currency: string; status: string }

/** Recent activity merged from real records: product selections, attributed conversions, commissions. */
export function useActivity() {
  const [items, setItems] = useState<ActivityItem[] | null>(null);
  const [tick, setTick] = useState(0);
  useLiveRefresh(() => setTick((t) => t + 1));
  useEffect(() => {
    (async () => {
      const [enr, attr, com] = await Promise.all([
        supabase.from('affiliate_products').select('id, product_id, enrollment_status, created_at, products(name)').order('created_at', { ascending: false }).limit(20),
        supabase.from('referral_attributions').select('id, product_id, attribution_status, sale_amount_cents, currency, created_at, products(name)').order('created_at', { ascending: false }).limit(20),
        supabase.from('commission_snapshots').select('id, product_id, amount_cents, currency, status, due_at, paid_at, voided_at, last_synced_at, products(name)').order('last_synced_at', { ascending: false }).limit(20),
      ]);
      const name = (r: { products?: { name: string } | { name: string }[] | null }) => (Array.isArray(r.products) ? r.products[0]?.name : r.products?.name) ?? 'Product';
      const list: ActivityItem[] = [
        ...((enr.data ?? []) as never[]).map((r: { id: string; product_id: string; enrollment_status: string; created_at: string; products: { name: string } | null }) => ({ id: `e-${r.id}`, product: name(r), productId: r.product_id, type: 'Product selected', date: r.created_at, amountCents: null, currency: 'usd', status: r.enrollment_status })),
        ...((attr.data ?? []) as never[]).map((r: { id: string; product_id: string; attribution_status: SaleRow['attribution_status']; sale_amount_cents: number | null; currency: string | null; created_at: string; products: { name: string } | null }) => ({ id: `a-${r.id}`, product: name(r), productId: r.product_id, type: SALE_LABEL[r.attribution_status], date: r.created_at, amountCents: null, currency: r.currency ?? 'usd', status: r.attribution_status === 'submitted' ? 'verifying' : r.attribution_status })),
        ...((com.data ?? []) as never[]).map((r: { id: string; product_id: string | null; amount_cents: number; currency: string; status: string; paid_at: string | null; voided_at: string | null; due_at: string | null; last_synced_at: string; products: { name: string } | null }) => ({ id: `c-${r.id}`, product: r.product_id ? name(r) : 'Unmatched sale', productId: r.product_id, type: 'Commission', date: r.paid_at ?? r.voided_at ?? r.last_synced_at, amountCents: r.amount_cents, currency: r.currency, status: r.status })),
      ];
      list.sort((a, b) => String(b.date ?? '').localeCompare(String(a.date ?? '')));
      setItems(list.slice(0, 12));
    })();
  }, [tick]);
  return items;
}
