import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { postAuthDestination } from '../../../shared/signup';
import { Alert, Field, PasswordInput } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { forgetProduct, recallProduct, rememberProduct, validProductParam } from '../../lib/selection';
import { useSeo } from '../../lib/seo';
import { supabase } from '../../lib/supabase';
import { AuthShell } from './AuthShell';

export default function Login() {
  useSeo({ title: 'Affiliate Log In', description: 'Log in to your Nexus Luma affiliate dashboard.', path: '/affiliate/login' });
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { session, loading } = useAuth();
  const productParam = validProductParam(params.get('product'));
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => rememberProduct(productParam), [productParam]);

  // Already signed in (including right after clicking the verification link) -> continue.
  useEffect(() => {
    if (loading || !session) return;
    const metaProduct = validProductParam((session.user.user_metadata?.selected_product_id as string) ?? null);
    const productId = productParam ?? recallProduct() ?? metaProduct;
    forgetProduct();
    navigate(postAuthDestination({ productId, next: params.get('next') }), { replace: true });
  }, [loading, session, navigate, params, productParam]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error: err } = await supabase.auth.signInWithPassword({ email: email.trim().toLowerCase(), password });
    setBusy(false);
    if (err) setError(/confirm/i.test(err.message) ? 'Please verify your email address first — check your inbox.' : 'Incorrect email or password.');
  };

  return (
    <AuthShell eyebrow="Affiliate portal" title="Welcome back." intro="Log in to manage your products, promo links and commissions.">
      {params.get('verified') && <div className="mb-6"><Alert kind="success">Email verified. Log in to continue.</Alert></div>}
      <form className="space-y-5" onSubmit={submit}>
        {error && <Alert kind="error">{error}</Alert>}
        <Field label="Email" htmlFor="email"><input id="email" type="email" className="input" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></Field>
        <Field label="Password" htmlFor="password"><PasswordInput id="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></Field>
        <div className="flex justify-end text-sm"><Link className="text-glow hover:underline" to="/affiliate/forgot-password">Forgot password?</Link></div>
        <button className="btn-primary w-full py-3.5 text-base" disabled={busy} aria-busy={busy}>{busy ? 'Signing in…' : 'Log In'}</button>
        <p className="text-center text-sm text-mist">New to Nexus Luma? <Link className="text-glow hover:underline" to={`/affiliate/signup${productParam ? `?product=${productParam}` : ''}`}>Become an affiliate</Link></p>
      </form>
    </AuthShell>
  );
}
