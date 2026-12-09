import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Icon } from '../../components/icons';
import { Alert, Field } from '../../components/ui';
import { useSeo } from '../../lib/seo';
import { AuthShell } from './AuthShell';
import { supabase } from '../../lib/supabase';

export default function ForgotPassword() {
  useSeo({ title: 'Reset your password', noindex: true });
  const [params] = useSearchParams();
  const [email, setEmail] = useState(params.get('email') ?? '');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error: err } = await supabase.auth.resetPasswordForEmail(email.trim().toLowerCase(), { redirectTo: `${window.location.origin}/affiliate/reset-password` });
    setBusy(false);
    if (err && /rate|seconds/i.test(err.message)) return setError('Please wait a minute before requesting another link.');
    setSent(true); // same message whether or not the account exists
  };
  return (
    <AuthShell eyebrow="Account help" title="Reset your password" intro="Enter your email and we'll send you a secure link to choose a new password." narrow>
      {sent ? (
        <div className="space-y-5">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-accent text-white shadow-cta"><Icon name="mail" className="h-6 w-6" /></div>
          <Alert kind="success">If an account exists for {email}, a reset link is on its way. It expires in 1 hour.</Alert>
          <div className="flex flex-wrap gap-2">
            <button className="btn-secondary" onClick={() => setSent(false)}>Send again</button>
            <Link className="btn-ghost" to="/affiliate/login">Back to log in</Link>
          </div>
        </div>
      ) : (
        <form className="space-y-5" onSubmit={submit}>
          {error && <Alert kind="error">{error}</Alert>}
          <Field label="Email" htmlFor="email"><input id="email" type="email" inputMode="email" className="input" autoComplete="email" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} required /></Field>
          <button className="btn-primary w-full py-3.5" disabled={busy} aria-busy={busy}>{busy ? 'Sending…' : 'Send reset link'}</button>
          <p className="text-center text-sm text-mist">Remembered it? <Link className="font-semibold text-glow hover:underline" to="/affiliate/login">Log in</Link></p>
        </form>
      )}
    </AuthShell>
  );
}
