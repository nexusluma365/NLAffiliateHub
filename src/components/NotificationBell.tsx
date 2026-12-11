import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { formatDate } from '../lib/format';
import { useLiveRefresh, type LiveNotification } from '../lib/live';
import { supabase } from '../lib/supabase';
import { Icon } from './icons';

/** Header bell: the affiliate's latest notifications, updated live; opening it marks them read. */
export function NotificationBell() {
  const [items, setItems] = useState<LiveNotification[]>([]);
  const [open, setOpen] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const load = useCallback(async () => {
    const { data } = await supabase.from('affiliate_notifications').select('*').order('created_at', { ascending: false }).limit(20);
    setItems((data as LiveNotification[]) ?? []);
  }, []);
  useEffect(() => void load(), [load]);
  useLiveRefresh(load);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    const onClick = (e: MouseEvent) => !panel.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onClick);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onClick);
    };
  }, [open]);

  const unread = items.filter((n) => !n.read_at).length;
  const toggle = async () => {
    const next = !open;
    setOpen(next);
    if (next && unread) {
      await supabase.rpc('mark_notifications_read');
      setItems((xs) => xs.map((n) => ({ ...n, read_at: n.read_at ?? new Date().toISOString() })));
    }
  };

  return (
    <div className="relative" ref={panel}>
      <button className="btn-ghost relative h-11 w-11 p-0" onClick={() => void toggle()} aria-expanded={open} aria-haspopup="dialog"
        aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}>
        <Icon name="bell" className="h-5 w-5" />
        {unread > 0 && <span className="absolute right-1.5 top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1 text-[10px] font-bold text-white">{unread > 9 ? '9+' : unread}</span>}
      </button>
      {open && (
        <div role="dialog" aria-label="Notifications" className="absolute right-0 top-12 z-50 w-[min(22rem,calc(100vw-2rem))] overflow-hidden rounded-2xl border border-line bg-deep shadow-2xl">
          <div className="border-b border-line px-4 py-3 text-sm font-semibold">Notifications</div>
          {items.length === 0 ? (
            <p className="px-4 py-6 text-sm text-mist">No notifications yet. Sales and commission updates appear here as they happen.</p>
          ) : (
            <ul className="max-h-96 divide-y divide-line overflow-y-auto" data-lenis-prevent>
              {items.map((n) => (
                <li key={n.id} className="px-4 py-3">
                  <p className="text-sm font-medium text-white">{n.title}</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-mist">{n.body}</p>
                  <p className="mt-1 text-[11px] text-mist/70">{formatDate(n.created_at)}</p>
                </li>
              ))}
            </ul>
          )}
          <Link to="/dashboard/earnings" onClick={() => setOpen(false)} className="block border-t border-line px-4 py-3 text-center text-sm font-semibold hover:bg-white/5">View sales &amp; earnings</Link>
        </div>
      )}
    </div>
  );
}
