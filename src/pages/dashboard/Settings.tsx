import { useState } from 'react';
import { PROMO_CHANNELS } from '../../../shared/schemas';
import { Alert, Field, PageHeader, StatusBadge } from '../../components/ui';
import { Icon } from '../../components/icons';
import { useAuth } from '../../lib/auth';
import { formatDate } from '../../lib/format';
import { supabase } from '../../lib/supabase';
import { PayoutMethodSection } from './PayoutSections';

type Msg = { kind: 'success' | 'error' | 'info'; text: string } | null;

/** Account Settings: profile, email, password, notifications, payout account and sign out. */
export default function Settings() {
  const { profile, affiliate, refresh, signOut } = useAuth();
  const [name, setName] = useState(profile?.full_name ?? '');
  const [website, setWebsite] = useState(affiliate?.website_url ?? '');
  const [channel, setChannel] = useState(affiliate?.promo_channel ?? '');
  const [newEmail, setNewEmail] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [nonce, setNonce] = useState('');
  const [needCode, setNeedCode] = useState(false);
  const [emails, setEmails] = useState(profile?.email_notifications !== false);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<Msg>(null);

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    if (!name.trim()) return setMsg({ kind: 'error', text: 'Enter your name.' });
    if (website && !/^https?:\/\/\S+$/i.test(website)) return setMsg({ kind: 'error', text: 'Website must start with https://' });
    setBusy('profile');
    const a = await supabase.from('profiles').update({ full_name: name.trim() }).eq('id', profile!.id);
    const b = affiliate ? await supabase.from('affiliates').update({ website_url: website || null, promo_channel: channel || null }).eq('id', affiliate.id) : { error: null };
    setBusy(null);
    if (a.error || b.error) return setMsg({ kind: 'error', text: 'Could not save your profile. Please try again.' });
    await refresh();
    setMsg({ kind: 'success', text: 'Profile saved.' });
  };

  const changeEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    const email = newEmail.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return setMsg({ kind: 'error', text: 'Enter a valid email address.' });
    if (email === profile?.email) return setMsg({ kind: 'error', text: 'That is already your email address.' });
    setBusy('email');
    const { error } = await supabase.auth.updateUser({ email }, { emailRedirectTo: `${window.location.origin}/dashboard/settings` });
    setBusy(null);
    if (error) return setMsg({ kind: 'error', text: /registered|exists/i.test(error.message) ? 'That email address is already in use.' : error.message });
    setNewEmail('');
    setMsg({ kind: 'info', text: `To finish, click the confirmation links we sent to ${profile?.email} and ${email}. Your email changes only after both are confirmed.` });
  };

  const changePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    if (pw.length < 10 || !/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return setMsg({ kind: 'error', text: 'Use at least 10 characters with a letter and a number.' });
    if (pw !== pw2) return setMsg({ kind: 'error', text: 'The two passwords do not match.' });
    if (needCode && !/^\d{6}$/.test(nonce.trim())) return setMsg({ kind: 'error', text: 'Enter the 6-digit code from the email we sent you.' });
    setBusy('password');
    const { error } = await supabase.auth.updateUser(needCode ? { password: pw, nonce: nonce.trim() } : { password: pw });
    if (error && !needCode && /reauthenticat/i.test(`${error.code ?? ''} ${error.message}`)) {
      // Signed in a while ago: Supabase requires a one-time code before the password can change.
      const r = await supabase.auth.reauthenticate();
      setBusy(null);
      if (r.error) return setMsg({ kind: 'error', text: 'We could not send a verification code. Please sign out, sign in again and retry.' });
      setNeedCode(true);
      return setMsg({ kind: 'info', text: `For your security, we emailed a 6-digit code to ${profile?.email}. Enter it below and press Update password again.` });
    }
    setBusy(null);
    if (error) return setMsg({ kind: 'error', text: /nonce|otp|expired|invalid/i.test(error.message) ? 'That code is invalid or has expired. Press Update password to get a new one.' : error.message });
    setPw('');
    setPw2('');
    setNonce('');
    setNeedCode(false);
    setMsg({ kind: 'success', text: 'Password updated.' });
  };

  const toggleEmails = async (on: boolean) => {
    setEmails(on);
    const { error } = await supabase.from('profiles').update({ email_notifications: on }).eq('id', profile!.id);
    if (error) {
      setEmails(!on);
      setMsg({ kind: 'error', text: 'Could not save your email preference.' });
    } else setMsg({ kind: 'success', text: on ? 'Commission emails turned on.' : 'Commission emails turned off.' });
  };

  return (
    <div className="max-w-3xl space-y-8">
      <PageHeader eyebrow="Account" title="Account Settings" />
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}

      <dl className="card grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
        <dt className="text-mist">Affiliate ID</dt><dd className="font-mono">{affiliate?.public_id}</dd>
        <dt className="text-mist">Email</dt><dd className="break-all">{profile?.email}</dd>
        <dt className="text-mist">Account status</dt><dd>{affiliate && <StatusBadge status={affiliate.status} />}</dd>
        <dt className="text-mist">Member since</dt><dd>{formatDate(affiliate?.application_date)}</dd>
      </dl>

      <section aria-labelledby="profile-title" className="card space-y-4">
        <h2 id="profile-title" className="h2">Profile</h2>
        <form className="space-y-4" onSubmit={(e) => void saveProfile(e)}>
          <Field label="Full name" htmlFor="sn"><input id="sn" className="input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required /></Field>
          <Field label="Website or social profile" htmlFor="sw"><input id="sw" className="input" value={website} onChange={(e) => setWebsite(e.target.value)} placeholder="https://" inputMode="url" /></Field>
          <Field label="Primary promotion channel" htmlFor="sc">
            <select id="sc" className="input" value={channel} onChange={(e) => setChannel(e.target.value)}>
              <option value="">Not specified</option>
              {PROMO_CHANNELS.map((c) => <option key={c} value={c}>{c.replace(/_/g, ' ')}</option>)}
            </select>
          </Field>
          <button className="btn-primary" disabled={busy !== null} aria-busy={busy === 'profile'}>{busy === 'profile' ? 'Saving…' : 'Save profile'}</button>
        </form>
      </section>

      <section aria-labelledby="email-title" className="card space-y-4">
        <div>
          <h2 id="email-title" className="h2">Email address</h2>
          <p className="mt-1 text-sm text-mist">For your security, we send confirmation links to both your current and your new address.</p>
        </div>
        <form className="space-y-4" onSubmit={(e) => void changeEmail(e)}>
          <Field label="New email address" htmlFor="se"><input id="se" type="email" className="input" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} autoComplete="email" required /></Field>
          <button className="btn-secondary" disabled={busy !== null} aria-busy={busy === 'email'}>{busy === 'email' ? 'Sending…' : 'Change email'}</button>
        </form>
      </section>

      <section aria-labelledby="pw-title" className="card space-y-4">
        <h2 id="pw-title" className="h2">Password</h2>
        <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => void changePassword(e)}>
          <Field label="New password" htmlFor="sp" hint="At least 10 characters, with a letter and a number."><input id="sp" type="password" className="input" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" required /></Field>
          <Field label="Confirm new password" htmlFor="sp2"><input id="sp2" type="password" className="input" value={pw2} onChange={(e) => setPw2(e.target.value)} autoComplete="new-password" required /></Field>
          {needCode && <Field label="Verification code" htmlFor="sn2" hint="Sent to your current email address."><input id="sn2" className="input" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={nonce} onChange={(e) => setNonce(e.target.value)} /></Field>}
          <div className="sm:col-span-2"><button className="btn-secondary" disabled={busy !== null} aria-busy={busy === 'password'}>{busy === 'password' ? 'Updating…' : 'Update password'}</button></div>
        </form>
      </section>

      <PayoutMethodSection />

      <section aria-labelledby="notify-title" className="card space-y-3">
        <h2 id="notify-title" className="h2">Email notifications</h2>
        <label className="flex items-start gap-3 text-sm">
          <input type="checkbox" className="mt-1 h-4 w-4" checked={emails} onChange={(e) => void toggleEmails(e.target.checked)} />
          <span><span className="block font-medium text-white">Commission activity emails</span>
            <span className="text-mist">New commissions, reversals and payout confirmations. Account and security emails are always sent.</span></span>
        </label>
      </section>

      <section aria-labelledby="signout-title" className="card flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 id="signout-title" className="h2">Sign out</h2>
          <p className="mt-1 text-sm text-mist">Ends your session on this device.</p>
        </div>
        <button className="btn-secondary" onClick={() => void signOut()}><Icon name="logout" className="h-4 w-4" />Sign out</button>
      </section>
    </div>
  );
}
