// Live affiliate data: Supabase Realtime pushes changes to the affiliate's own rows
// (RLS applies to postgres_changes), and every open dashboard view refreshes itself.
// A 60-second refresh while the tab is visible covers environments where Realtime is off.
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
      .on('postgres_changes', { event: '*', schema: 'public', table: 'commission_snapshots', filter }, changed)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'referral_attributions', filter }, changed)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'affiliate_notifications', filter }, (payload) => {
        cb.current(payload.new as LiveNotification);
        changed();
      })
      .subscribe();
    const poll = window.setInterval(() => { if (document.visibilityState === 'visible') changed(); }, 60_000);
    return () => {
      window.clearInterval(poll);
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
