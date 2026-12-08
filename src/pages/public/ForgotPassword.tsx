import { useState } from 'react';
import { Alert, Field } from '../../components/ui';
import { useSeo } from '../../lib/seo';
import { AuthShell } from './AuthShell';
import { supabase } from '../../lib/supabase';

export default function ForgotPassword() {
  useSeo({ title: "Reset your password", noindex: true });
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    await supabase.auth.resetPasswordForEmail(email.trim().toLowerCase(), { redirectTo: `${window.location.origin}/affiliate/reset-password` });
    setBusy(false);
    setSent(true); // same message whether or not the account exists
  };
  return (
    <AuthShell title="Reset your password">
      {sent ? (
        <div><Alert kind="success">If an account exists for {email}, a reset link is on its way.</Alert></div>
      ) : (
        <form className="space-y-5" onSubmit={submit}>
          <Field label="Email" htmlFor="email"><input id="email" type="email" className="input" value={email} onChange={(e) => setEmail(e.target.value)} required /></Field>
          <button className="btn-primary w-full" disabled={busy}>Send reset link</button>
        </form>
      )}
    </AuthShell>
  );
}
