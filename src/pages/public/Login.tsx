import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { postAuthDestination, verificationRedirectUrl } from '../../../shared/signup';
import { Icon } from '../../components/icons';
import { Alert, Field, PasswordInput } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { forgetProduct, recallProduct, rememberProduct, validProductParam } from '../../lib/selection';
import { useSeo } from '../../lib/seo';
import { supabase } from '../../lib/supabase';
import { AuthShell } from './AuthShell';

export default function Login() {
  useSeo({ title: 'Log in', description: 'Log in to your Nexus Luma affiliate dashboard.', path: '/affiliate/login' });
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { session, loading } = useAuth();
  const productParam = validProductParam(params.get('product'));
  const [email, setEmail] = useState(params.get('email') ?? '');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [unverified, setUnverified] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<'login' | 'link' | 'resend' | null>(null);

  useEffect(() => rememberProduct(productParam), [productParam]);

  // Already signed in (including right after clicking a verification or sign-in link) -> continue.
  useEffect(() => {
    if (loading || !session) return;
    const metaProduct = validProductParam((session.user.user_metadata?.selected_product_id as string) ?? null);
    const productId = productParam ?? recallProduct() ?? metaProduct;
    forgetProduct();
    navigate(postAuthDestination({ productId, next: params.get('next') }), { replace: true });
  }, [loading, session, navigate, params, productParam]);

  const cleanEmail = () => email.trim().toLowerCase();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('login');
    setError(null);
    setNotice(null);
    setUnverified(false);
    const { error: err } = await supabase.auth.signInWithPassword({ email: cleanEmail(), password });
    setBusy(null);
    if (!err) return;
    if (/confirm/i.test(err.message)) {
      setUnverified(true);
      setError('Please verify your email address first — check your inbox for the link.');
    } else if (/rate|too many/i.test(err.message)) setError('Too many attempts. Please wait a minute and try again.');
    else setError('That email and password don’t match. Try again, or use “Email me a sign-in link”.');
  };

  const emailLink = async () => {
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(cleanEmail())) return setError('Enter your email address first.');
    setBusy('link');
    setError(null);
    const { error: err } = await supabase.auth.signInWithOtp({ email: cleanEmail(), options: { shouldCreateUser: false, emailRedirectTo: `${window.location.origin}/affiliate/login` } });
    setBusy(null);
    // Same message whether or not the account exists (no account enumeration).
    if (err && /rate|seconds/i.test(err.message)) return setError('Please wait a minute before requesting another link.');
    setNotice(`If ${cleanEmail()} has an account, a sign-in link is on its way. Open it on this device.`);
  };

  const resendVerification = async () => {
    setBusy('resend');
    await supabase.auth.resend({ type: 'signup', email: cleanEmail(), options: { emailRedirectTo: verificationRedirectUrl(window.location.origin, productParam) } });
    setBusy(null);
    setUnverified(false);
    setError(null);
    setNotice('A new verification email is on its way.');
  };

  return (
    <AuthShell eyebrow="Affiliate portal" title="Welcome back." intro="Log in to your products, links and earnings.">
      {params.get('verified') && <div className="mb-5"><Alert kind="success">Email verified — log in to continue.</Alert></div>}
      <form className="space-y-5" onSubmit={submit}>
        {error && (
          <Alert kind="error">
            {error}{' '}
            {unverified && <button type="button" className="font-semibold underline" disabled={busy !== null} onClick={() => void resendVerification()}>Resend verification email</button>}
          </Alert>
        )}
        {notice && <Alert kind="success">{notice}</Alert>}
        <Field label="Email" htmlFor="email"><input id="email" type="email" inputMode="email" className="input" autoComplete="email" autoFocus={!email} value={email} onChange={(e) => setEmail(e.target.value)} required /></Field>
        <Field label="Password" htmlFor="password">
          <PasswordInput id="password" autoComplete="current-password" autoFocus={Boolean(email)} value={password} onChange={(e) => setPassword(e.target.value)} required />
        </Field>
        <div className="flex justify-end text-sm"><Link className="text-glow hover:underline" to={`/affiliate/forgot-password${email ? `?email=${encodeURIComponent(cleanEmail())}` : ''}`}>Forgot password?</Link></div>
        <button className="btn-primary w-full py-3.5 text-base" disabled={busy !== null} aria-busy={busy === 'login'}>{busy === 'login' ? 'Signing in…' : 'Log in'}</button>
        <div className="flex items-center gap-3 text-xs uppercase tracking-wider text-mist"><span className="h-px flex-1 bg-line" />or<span className="h-px flex-1 bg-line" /></div>
        <button type="button" className="btn-secondary w-full" disabled={busy !== null} onClick={() => void emailLink()}>
          <Icon name="mail" className="h-4 w-4" />{busy === 'link' ? 'Sending link…' : 'Email me a sign-in link'}
        </button>
        <p className="text-center text-sm text-mist">New here? <Link className="font-semibold text-glow hover:underline" to={`/affiliate/signup${productParam ? `?product=${productParam}` : ''}`}>Create a free account</Link></p>
      </form>
    </AuthShell>
  );
}
