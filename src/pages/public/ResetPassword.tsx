import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Alert, Field, PasswordInput, Spinner } from '../../components/ui';
import { useSeo } from '../../lib/seo';
import { AuthShell } from './AuthShell';
import { useAuth } from '../../lib/auth';
import { supabase } from '../../lib/supabase';

export default function ResetPassword() {
  useSeo({ title: 'Choose a new password', noindex: true });
  const { session, loading, profile } = useAuth();
  const navigate = useNavigate();
  const [pw, setPw] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pw.length < 10 || !/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return setError('Use at least 10 characters with a letter and a number.');
    setBusy(true);
    const { error: err } = await supabase.auth.updateUser({ password: pw });
    setBusy(false);
    if (err) return setError(/same/i.test(err.message) ? 'Choose a password you haven’t used before.' : 'Could not update your password. Request a new link and try again.');
    navigate(profile?.role === 'admin' ? '/admin' : '/dashboard', { replace: true });
  };
  if (loading) return <div className="mx-auto max-w-md px-4 py-16"><Spinner label="Checking your reset link…" /></div>;
  if (!session)
    return (
      <AuthShell eyebrow="Account help" title="This link has expired" narrow>
        <Alert kind="warning">Reset links work once and expire after an hour.</Alert>
        <Link className="btn-primary mt-6" to="/affiliate/forgot-password">Send me a new link</Link>
      </AuthShell>
    );
  return (
    <AuthShell eyebrow="Account help" title="Choose a new password" narrow>
      <form className="space-y-5" onSubmit={submit}>
        {error && <Alert kind="error">{error}</Alert>}
        <Field label="New password" htmlFor="pw" hint="At least 10 characters, with a letter and a number. Use the eye icon to check it.">
          <PasswordInput id="pw" autoComplete="new-password" autoFocus value={pw} onChange={(e) => setPw(e.target.value)} />
        </Field>
        <button className="btn-primary w-full py-3.5" disabled={busy} aria-busy={busy}>{busy ? 'Saving…' : 'Save new password'}</button>
      </form>
    </AuthShell>
  );
}
