import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Alert, Field, PasswordInput } from '../../components/ui';
import { useSeo } from '../../lib/seo';
import { AuthShell } from './AuthShell';
import { useAuth } from '../../lib/auth';
import { supabase } from '../../lib/supabase';

export default function ResetPassword() {
  useSeo({ title: "Choose a new password", noindex: true });
  const { session, loading } = useAuth();
  const navigate = useNavigate();
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pw.length < 10 || !/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return setError('Use at least 10 characters with a letter and a number.');
    if (pw !== pw2) return setError('Passwords do not match.');
    const { error: err } = await supabase.auth.updateUser({ password: pw });
    if (err) return setError(err.message);
    navigate('/dashboard');
  };
  if (!loading && !session) return <Alert kind="error">This reset link is invalid or has expired. Request a new one.</Alert>;
  return (
    <AuthShell title="Choose a new password">
      <form className="space-y-5" onSubmit={submit}>
        {error && <Alert kind="error">{error}</Alert>}
        <Field label="New password" htmlFor="pw"><PasswordInput id="pw" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
        <Field label="Confirm new password" htmlFor="pw2"><PasswordInput id="pw2" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} /></Field>
        <button className="btn-primary w-full">Update password</button>
      </form>
    </AuthShell>
  );
}
