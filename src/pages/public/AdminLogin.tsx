import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Icon } from '../../components/icons';
import { Alert, Field, PasswordInput } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { useSeo } from '../../lib/seo';
import { supabase } from '../../lib/supabase';
import { AuthShell } from './AuthShell';

/**
 * Admin sign-in (opened with ⌘A / Ctrl+A anywhere outside a text field, or /admin/login).
 * Only accounts with the admin role continue; access is enforced by the server and database (RLS),
 * not by this page.
 */
export default function AdminLogin() {
  useSeo({ title: 'Admin sign in', noindex: true });
  const navigate = useNavigate();
  const { session, profile, loading, refresh, signOut } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!loading && session && profile?.role === 'admin') navigate('/admin', { replace: true });
  }, [loading, session, profile, navigate]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { data, error: err } = await supabase.auth.signInWithPassword({ email: email.trim().toLowerCase(), password });
    if (err || !data.user) {
      setBusy(false);
      return setError(/confirm/i.test(err?.message ?? '') ? 'Verify this email address first.' : 'Incorrect email or password.');
    }
    const { data: p } = await supabase.from('profiles').select('role').eq('auth_user_id', data.user.id).maybeSingle();
    if (p?.role !== 'admin') {
      await supabase.auth.signOut();
      setBusy(false);
      return setError('This account does not have admin access.');
    }
    await refresh();
    setBusy(false);
    navigate('/admin', { replace: true });
  };

  const signedInNonAdmin = !loading && session && profile && profile.role !== 'admin';

  return (
    <AuthShell eyebrow="Nexus Luma administration" title="Admin sign in" intro="Manage products, affiliates, orders and payouts." narrow>
      <div className="mb-6 flex items-center gap-3 rounded-xl border border-line bg-white/5 px-4 py-3 text-sm text-mist">
        <Icon name="shield" className="h-5 w-5 shrink-0 text-glow" />
        <span>Tip: press <kbd className="rounded border border-line px-1.5 py-0.5 font-mono text-xs text-white">⌘ A</kbd> on Mac or <kbd className="rounded border border-line px-1.5 py-0.5 font-mono text-xs text-white">Ctrl A</kbd> on Windows from any page to come here.</span>
      </div>
      {signedInNonAdmin ? (
        <div className="space-y-4">
          <Alert kind="info">You're signed in as {profile.email}, which is not an admin account.</Alert>
          <div className="flex flex-wrap gap-2">
            <button className="btn-primary" onClick={() => void signOut()}>Sign out and use admin credentials</button>
            <Link className="btn-ghost" to="/dashboard">Back to my dashboard</Link>
          </div>
        </div>
      ) : (
        <form className="space-y-5" onSubmit={submit}>
          {error && <Alert kind="error">{error}</Alert>}
          <Field label="Admin email" htmlFor="admin-email"><input id="admin-email" type="email" className="input" autoComplete="username" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} required /></Field>
          <Field label="Password" htmlFor="admin-password"><PasswordInput id="admin-password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></Field>
          <button className="btn-primary w-full py-3.5" disabled={busy} aria-busy={busy}>{busy ? 'Signing in…' : 'Sign in to admin'}</button>
          <p className="text-center text-sm text-mist"><Link className="text-glow hover:underline" to="/affiliate/forgot-password">Forgot password?</Link></p>
        </form>
      )}
    </AuthShell>
  );
}
