import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from './auth';

function isEditable(el: EventTarget | null): boolean {
  const n = el as HTMLElement | null;
  if (!n) return false;
  const tag = n.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || n.isContentEditable;
}

/**
 * ⌘A (Mac) / Ctrl+A (Windows, Linux) outside a text field opens the admin area (or admin sign-in).
 * Inside text fields the normal "select all" still works. This is a convenience only: admin
 * access is enforced on the server and in the database.
 */
export function useAdminShortcut() {
  const navigate = useNavigate();
  const { session, profile } = useAuth();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Autofill and IME fire keydown events without a key.
      if (typeof e.key !== 'string' || e.key.toLowerCase() !== 'a' || e.altKey || e.shiftKey) return;
      const mac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
      if (!(mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey)) return;
      if (isEditable(e.target) || isEditable(document.activeElement)) return;
      e.preventDefault();
      navigate(session && profile?.role === 'admin' ? '/admin' : '/admin/login');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigate, session, profile]);
}
