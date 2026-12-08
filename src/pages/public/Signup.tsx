import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { affiliateSignupSchema, PROMO_CHANNELS } from '../../../shared/schemas';
import { isExistingAccountSignup, postAuthDestination, verificationRedirectUrl } from '../../../shared/signup';
import { Icon } from '../../components/icons';
import { Alert, Field, PasswordInput } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { recallProduct, rememberProduct, validProductParam } from '../../lib/selection';
import { useSeo } from '../../lib/seo';
import { supabase } from '../../lib/supabase';
import { AuthShell } from './AuthShell';

type Errors = Partial<Record<string, string>>;
const CHANNEL_LABELS: Record<string, string> = { blog_or_website: 'Blog or website', email_list: 'Email list', youtube: 'YouTube', instagram: 'Instagram', tiktok: 'TikTok', facebook: 'Facebook', x_twitter: 'X (Twitter)', linkedin: 'LinkedIn', podcast: 'Podcast', paid_ads: 'Paid advertising', other: 'Other' };

export default function Signup() {
  useSeo({ title: 'Become an Affiliate', description: 'Create your Nexus Luma affiliate account to discover digital products, access promotional links and track your affiliate activity.', path: '/affiliate/signup' });
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { session } = useAuth();
  const productId = validProductParam(params.get('product')) ?? recallProduct();
  const [form, setForm] = useState({ fullName: '', email: '', password: '', confirmPassword: '', website: '', promoChannel: '', acceptTerms: false });
  const [errors, setErrors] = useState<Errors>({});
  const [state, setState] = useState<'idle' | 'submitting' | 'check_email' | 'exists'>('idle');
  const [formError, setFormError] = useState<string | null>(null);
  const [productName, setProductName] = useState<string | null>(null);

  useEffect(() => {
    rememberProduct(productId);
    if (productId) supabase.from('products').select('name').eq('id', productId).maybeSingle().then(({ data }) => setProductName(data?.name ?? null));
  }, [productId]);

  useEffect(() => {
    if (session) navigate(postAuthDestination({ productId }), { replace: true });
  }, [session, navigate, productId]);

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.type === 'checkbox' ? (e.target as HTMLInputElement).checked : e.target.value }));
  const invalid = (k: string) => ({ 'aria-invalid': Boolean(errors[k]) || undefined, 'aria-describedby': errors[k] ? `${k}-error` : undefined });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const parsed = affiliateSignupSchema.safeParse(form);
    if (!parsed.success) {
      const errs: Errors = {};
      for (const i of parsed.error.issues) errs[String(i.path[0])] ??= i.message;
      setErrors(errs);
      document.getElementById(Object.keys(errs)[0])?.focus();
      return;
    }
    setErrors({});
    setState('submitting');
    const d = parsed.data;
    const { data, error } = await supabase.auth.signUp({
      email: d.email,
      password: d.password,
      options: {
        emailRedirectTo: verificationRedirectUrl(window.location.origin, productId),
        data: { full_name: d.fullName, signup_type: 'affiliate', website_url: d.website ?? '', promo_channel: d.promoChannel, terms_accepted: 'true', selected_product_id: productId ?? '' },
      },
    });
    if (error) {
      setState('idle');
      setFormError(/registered|exists/i.test(error.message) ? 'An account with this email already exists. Please log in.' : error.message);
      return;
    }
    if (isExistingAccountSignup(data)) return setState('exists');
    if (data.session) return navigate(postAuthDestination({ productId }), { replace: true });
    setState('check_email');
  };

  const loginLink = `/affiliate/login${productId ? `?product=${productId}` : ''}`;

  if (state === 'check_email')
    return (
      <AuthShell eyebrow="Almost there" title="Check your inbox">
        <div className="card space-y-4 p-6" role="status">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-accent/20"><Icon name="mail" className="h-6 w-6 text-white" /></div>
          <p className="text-white/90">We sent a verification link to <strong>{form.email}</strong>.</p>
          <ol className="list-decimal space-y-1 pl-5 text-sm text-mist">
            <li>Open the email from Nexus Luma and click the verification link.</li>
            <li>Log in with your new password.</li>
            <li>{productName ? <>We'll take you straight to <strong className="text-white">{productName}</strong>'s promotion center.</> : 'You will land on your affiliate dashboard.'}</li>
          </ol>
          <p className="text-xs text-mist">Didn't get it? Check spam, or try signing up again in a few minutes.</p>
        </div>
      </AuthShell>
    );
  if (state === 'exists')
    return (
      <AuthShell eyebrow="Welcome back" title="You already have an account">
        <Alert kind="info">An account with this email already exists. Log in to continue{productName ? ` promoting ${productName}` : ''}.</Alert>
        <Link className="btn-primary mt-6" to={loginLink}>Log in</Link>
      </AuthShell>
    );

  return (
    <AuthShell eyebrow="Affiliate registration" title="Your next opportunity starts here."
      intro={<>Create your Nexus Luma affiliate account to discover digital products, access promotional links, and track your affiliate activity.</>}>
      {productName && (
        <div className="mb-6 flex items-center gap-3 rounded-xl border border-glow/25 bg-accent/10 px-4 py-3 text-sm">
          <Icon name="link" className="h-4 w-4 shrink-0 text-white" />
          <span>You're signing up to promote <strong className="text-white">{productName}</strong>. We'll keep it selected for you.</span>
        </div>
      )}
      <form className="space-y-5" onSubmit={submit} noValidate>
        {formError && <Alert kind="error">{formError}</Alert>}
        <Field label="Full name" htmlFor="fullName" error={errors.fullName}>
          <input id="fullName" className="input" autoComplete="name" value={form.fullName} onChange={set('fullName')} {...invalid('fullName')} />
        </Field>
        <Field label="Email" htmlFor="email" error={errors.email}>
          <input id="email" type="email" className="input" autoComplete="email" value={form.email} onChange={set('email')} {...invalid('email')} />
        </Field>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label="Password" htmlFor="password" error={errors.password} hint="10+ characters, with a letter and a number.">
            <PasswordInput id="password" autoComplete="new-password" value={form.password} onChange={set('password')} {...invalid('password')} />
          </Field>
          <Field label="Confirm password" htmlFor="confirmPassword" error={errors.confirmPassword}>
            <PasswordInput id="confirmPassword" autoComplete="new-password" value={form.confirmPassword} onChange={set('confirmPassword')} {...invalid('confirmPassword')} />
          </Field>
        </div>
        <Field label="Primary promotional channel" htmlFor="promoChannel" error={errors.promoChannel}>
          <select id="promoChannel" className="input" value={form.promoChannel} onChange={set('promoChannel')} {...invalid('promoChannel')}>
            <option value="">Choose your main channel…</option>
            {PROMO_CHANNELS.map((c) => <option key={c} value={c}>{CHANNEL_LABELS[c] ?? c}</option>)}
          </select>
        </Field>
        <Field label="Website or social profile (optional)" htmlFor="website" error={errors.website}>
          <input id="website" type="url" className="input" placeholder="https://" value={form.website} onChange={set('website')} {...invalid('website')} />
        </Field>
        <div>
          <label className="flex items-start gap-3 text-sm text-white/90">
            <input id="acceptTerms" type="checkbox" checked={form.acceptTerms} onChange={set('acceptTerms')} className="mt-0.5 h-5 w-5 shrink-0 accent-accent" {...invalid('acceptTerms')} />
            <span>I agree to the <Link className="text-glow hover:underline" to="/affiliate-agreement" target="_blank">Affiliate Agreement</Link>, <Link className="text-glow hover:underline" to="/terms" target="_blank">Terms</Link> and <Link className="text-glow hover:underline" to="/privacy" target="_blank">Privacy Policy</Link>.</span>
          </label>
          {errors.acceptTerms && <p id="acceptTerms-error" role="alert" className="mt-1.5 text-xs text-red-300">{errors.acceptTerms}</p>}
        </div>
        <button className="btn-primary w-full py-3.5 text-base" disabled={state === 'submitting'} aria-busy={state === 'submitting'}>
          {state === 'submitting' ? <><span className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" aria-hidden />Creating your account…</> : 'Create My Affiliate Account'}
        </button>
        <p className="text-center text-sm text-mist">Already have an account? <Link className="text-glow hover:underline" to={loginLink}>Log in</Link></p>
      </form>
    </AuthShell>
  );
}
