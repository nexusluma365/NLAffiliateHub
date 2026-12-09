// Live affiliate data: Supabase Realtime pushes changes to the affiliate's own rows (RLS applies to
// postgres_changes) — commissions, payouts, product selections and notifications — and every open
// dashboard view refreshes itself. Click activity is not pushed (it is high-volume); a 30-second
// refresh while the tab is visible keeps it current and covers environments where Realtime is off.
import { useEffect, useRef } from 'react';
import { supabase } from './supabase';

const bus = new EventTarget();

export interface LiveNotification { id: string; kind: string; title: string; body: string; product_id: string | null; created_at: string; read_at: string | null }

/** Mount once (DashboardLayout). Calls onNotification for each new notification row. */
export function useAffiliateLiveChannel(affiliateId: string | undefined, onNotification: (n: LiveNotification) => void) {
  const cb = useRef(onNotification);
  cb.current = onNotification;
  useEffect(() => {
    if (!affiliateId) return;
    const changed = () => bus.dispatchEvent(new Event('change'));
    const filter = `affiliate_id=eq.${affiliateId}`;
    const channel = supabase
      .channel(`affiliate-live-${affiliateId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'commissions', filter }, changed)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'payouts', filter }, changed)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'affiliate_products', filter }, changed)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'affiliate_notifications', filter }, (payload) => {
        cb.current(payload.new as LiveNotification);
        changed();
      })
      .subscribe();
    const poll = window.setInterval(() => { if (document.visibilityState === 'visible') changed(); }, 30_000);
    const onVisible = () => { if (document.visibilityState === 'visible') changed(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(poll);
      document.removeEventListener('visibilitychange', onVisible);
      void supabase.removeChannel(channel);
    };
  }, [affiliateId]);
}

/** Re-run fn whenever live data changes. */
export function useLiveRefresh(fn: () => void) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    const on = () => ref.current();
    bus.addEventListener('change', on);
    return () => bus.removeEventListener('change', on);
  }, []);
}

/** Ask every open view to reload (after the user changes something). */
export function notifyLiveChange() {
  bus.dispatchEvent(new Event('change'));
}
