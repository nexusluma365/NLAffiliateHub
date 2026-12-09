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

/** Live password checklist so people know the rules before they submit. */
function PasswordRules({ value }: { value: string }) {
  const rules = [
    { ok: value.length >= 10, text: 'At least 10 characters' },
    { ok: /[A-Za-z]/.test(value), text: 'A letter' },
    { ok: /\d/.test(value), text: 'A number' },
  ];
  return (
    <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs" aria-live="polite">
      {rules.map((r) => (
        <li key={r.text} className={`flex items-center gap-1.5 transition-colors ${r.ok ? 'text-emerald-300' : 'text-mist'}`}>
          <Icon name={r.ok ? 'check' : 'info'} className="h-3.5 w-3.5" />{r.text}
        </li>
      ))}
    </ul>
  );
}

export default function Signup() {
  useSeo({ title: 'Create your affiliate account', description: 'Create your free Nexus Luma affiliate account, choose products to promote and get your tracking links instantly.', path: '/affiliate/signup' });
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { session } = useAuth();
  const productId = validProductParam(params.get('product')) ?? recallProduct();
  const [form, setForm] = useState({ fullName: '', email: params.get('email') ?? '', password: '', website: '', promoChannel: '', acceptTerms: false });
  const [errors, setErrors] = useState<Errors>({});
  const [state, setState] = useState<'idle' | 'submitting' | 'check_email' | 'exists'>('idle');
  const [formError, setFormError] = useState<string | null>(null);
  const [productName, setProductName] = useState<string | null>(null);
  const [resend, setResend] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');

  useEffect(() => {
    rememberProduct(productId);
    if (productId) supabase.from('products').select('name').eq('id', productId).maybeSingle().then(({ data }) => setProductName(data?.name ?? null));
  }, [productId]);

  useEffect(() => {
    if (session) navigate(postAuthDestination({ productId }), { replace: true });
  }, [session, navigate, productId]);

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const v = e.target.type === 'checkbox' ? (e.target as HTMLInputElement).checked : e.target.value;
    setForm((f) => ({ ...f, [k]: v }));
    if (errors[k]) setErrors((x) => ({ ...x, [k]: undefined }));
  };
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
        data: { full_name: d.fullName, signup_type: 'affiliate', website_url: d.website ?? '', promo_channel: d.promoChannel ?? '', terms_accepted: 'true', selected_product_id: productId ?? '' },
      },
    });
    if (error) {
      setState('idle');
      setFormError(/registered|exists/i.test(error.message) ? 'An account with this email already exists. Please log in.'
        : /rate limit|too many/i.test(error.message) ? 'Too many attempts. Please wait a minute and try again.'
        : 'We could not create your account right now. Please try again.');
      return;
    }
    if (isExistingAccountSignup(data)) return setState('exists');
    if (data.session) return navigate(postAuthDestination({ productId }), { replace: true });
    setState('check_email');
  };

  const resendEmail = async () => {
    setResend('sending');
    const { error } = await supabase.auth.resend({ type: 'signup', email: form.email.trim().toLowerCase(), options: { emailRedirectTo: verificationRedirectUrl(window.location.origin, productId) } });
    setResend(error ? 'error' : 'sent');
  };

  const loginLink = `/affiliate/login${productId ? `?product=${productId}` : ''}`;

  if (state === 'check_email')
    return (
      <AuthShell eyebrow="Almost there" title="Check your inbox" narrow>
        <div className="space-y-5" role="status">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-accent text-white shadow-cta"><Icon name="mail" className="h-6 w-6" /></div>
          <p className="text-white/90">We sent a verification link to <strong className="text-white">{form.email}</strong>. Click it to activate your account{productName ? <> and start promoting <strong className="text-white">{productName}</strong></> : ''}.</p>
          <ol className="list-decimal space-y-1 pl-5 text-sm text-mist">
            <li>Open the email from Nexus Luma (check Spam or Promotions too).</li>
            <li>Click <strong className="text-white">Confirm your email</strong>.</li>
            <li>Log in — your dashboard is ready.</li>
          </ol>
          {resend === 'sent' && <Alert kind="success">A new verification email is on its way.</Alert>}
          {resend === 'error' && <Alert kind="warning">Please wait a minute before requesting another email.</Alert>}
          <div className="flex flex-wrap gap-2">
            <button className="btn-secondary" disabled={resend === 'sending'} onClick={() => void resendEmail()}>{resend === 'sending' ? 'Sending…' : 'Resend email'}</button>
            <Link className="btn-ghost" to={loginLink}>I've verified — log in</Link>
          </div>
          <p className="text-xs text-mist">Wrong email? <button className="font-semibold underline" onClick={() => { setState('idle'); setResend('idle'); }}>Go back and fix it</button></p>
        </div>
      </AuthShell>
    );
  if (state === 'exists')
    return (
      <AuthShell eyebrow="Welcome back" title="You already have an account" narrow>
        <Alert kind="info">An account with {form.email} already exists. Log in to continue{productName ? ` promoting ${productName}` : ''}.</Alert>
        <div className="mt-6 flex flex-wrap gap-2">
          <Link className="btn-primary" to={`${loginLink}${loginLink.includes('?') ? '&' : '?'}email=${encodeURIComponent(form.email)}`}>Log in</Link>
          <Link className="btn-ghost" to="/affiliate/forgot-password">Forgot password?</Link>
        </div>
      </AuthShell>
    );

  return (
    <AuthShell eyebrow="Free affiliate account" title="Start earning in minutes." intro="Create your account, pick up to two products, and get your tracking links instantly.">
      {productName && (
        <div className="mb-6 flex items-center gap-3 rounded-xl border border-glow/25 bg-accent/10 px-4 py-3 text-sm">
          <Icon name="link" className="h-4 w-4 shrink-0 text-white" />
          <span>You're signing up to promote <strong className="text-white">{productName}</strong>. We'll keep it ready for you.</span>
        </div>
      )}
      <form className="space-y-5" onSubmit={submit} noValidate>
        {formError && <Alert kind="error">{formError} {/already exists/.test(formError) && <Link className="font-semibold underline" to={loginLink}>Log in</Link>}</Alert>}
        <Field label="Full name" htmlFor="fullName" error={errors.fullName}>
          <input id="fullName" className="input" autoComplete="name" autoFocus value={form.fullName} onChange={set('fullName')} {...invalid('fullName')} />
        </Field>
        <Field label="Email" htmlFor="email" error={errors.email}>
          <input id="email" type="email" inputMode="email" className="input" autoComplete="email" value={form.email} onChange={set('email')} {...invalid('email')} />
        </Field>
        <Field label="Password" htmlFor="password" error={errors.password}>
          <PasswordInput id="password" autoComplete="new-password" value={form.password} onChange={set('password')} {...invalid('password')} />
          <PasswordRules value={form.password} />
        </Field>
        <details className="group rounded-xl border border-line px-4 py-3">
          <summary className="cursor-pointer list-none text-sm font-medium text-white/90">
            <span className="inline-flex items-center gap-2"><Icon name="plus" className="h-4 w-4 transition group-open:rotate-45" />Tell us how you'll promote <span className="font-normal text-mist">(optional)</span></span>
          </summary>
          <div className="mt-4 space-y-4">
            <Field label="Main channel" htmlFor="promoChannel" error={errors.promoChannel}>
              <select id="promoChannel" className="input" value={form.promoChannel} onChange={set('promoChannel')}>
                <option value="">Choose…</option>
                {PROMO_CHANNELS.map((c) => <option key={c} value={c}>{CHANNEL_LABELS[c] ?? c}</option>)}
              </select>
            </Field>
            <Field label="Website or social profile" htmlFor="website" error={errors.website}>
              <input id="website" type="url" className="input" placeholder="https://" value={form.website} onChange={set('website')} {...invalid('website')} />
            </Field>
          </div>
        </details>
        <div>
          <label className="flex items-start gap-3 text-sm text-white/90">
            <input id="acceptTerms" type="checkbox" checked={form.acceptTerms} onChange={set('acceptTerms')} className="mt-0.5 h-5 w-5 shrink-0 accent-accent" {...invalid('acceptTerms')} />
            <span>I agree to the <Link className="text-glow hover:underline" to="/affiliate-agreement" target="_blank">Affiliate Agreement</Link>, <Link className="text-glow hover:underline" to="/terms" target="_blank">Terms</Link> and <Link className="text-glow hover:underline" to="/privacy" target="_blank">Privacy Policy</Link>.</span>
          </label>
          {errors.acceptTerms && <p id="acceptTerms-error" role="alert" className="mt-1.5 text-xs text-red-300">{errors.acceptTerms}</p>}
        </div>
        <button className="btn-primary w-full py-3.5 text-base" disabled={state === 'submitting'} aria-busy={state === 'submitting'}>
          {state === 'submitting' ? <><span className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" aria-hidden />Creating your account…</> : 'Create my free account'}
        </button>
        <p className="text-center text-sm text-mist">Already have an account? <Link className="font-semibold text-glow hover:underline" to={loginLink}>Log in</Link></p>
      </form>
    </AuthShell>
  );
}
