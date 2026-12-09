import { useState } from 'react';
import { Link } from 'react-router-dom';
import { PROMO_CHANNELS } from '../../../shared/schemas';
import { Alert, Field, PageHeader, StatusBadge } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { formatDate } from '../../lib/format';
import { supabase } from '../../lib/supabase';

export default function Profile() {
  const { profile, affiliate, refresh } = useAuth();
  const [name, setName] = useState(profile?.full_name ?? '');
  const [website, setWebsite] = useState(affiliate?.website_url ?? '');
  const [channel, setChannel] = useState(affiliate?.promo_channel ?? '');
  const [pw, setPw] = useState('');
  const [emails, setEmails] = useState(profile?.email_notifications !== false);
  const toggleEmails = async (on: boolean) => {
    setEmails(on);
    const { error } = await supabase.from('profiles').update({ email_notifications: on }).eq('id', profile!.id);
    if (error) {
      setEmails(!on);
      setMsg({ kind: 'error', text: 'Could not save your email preference.' });
    } else setMsg({ kind: 'success', text: on ? 'Commission emails turned on.' : 'Commission emails turned off.' });
  };
  const [msg, setMsg] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    if (website && !/^https?:\/\/\S+$/i.test(website)) return setMsg({ kind: 'error', text: 'Website must start with https://' });
    const a = await supabase.from('profiles').update({ full_name: name.trim() }).eq('id', profile!.id);
    const b = await supabase.from('affiliates').update({ website_url: website || null, promo_channel: channel || null }).eq('id', affiliate!.id);
    if (a.error || b.error) return setMsg({ kind: 'error', text: 'Could not save your profile.' });
    await refresh();
    setMsg({ kind: 'success', text: 'Profile saved.' });
  };

  const changePassword = async () => {
    if (pw.length < 10 || !/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return setMsg({ kind: 'error', text: 'Use at least 10 characters with a letter and a number.' });
    const { error } = await supabase.auth.updateUser({ password: pw });
    setPw('');
    setMsg(error ? { kind: 'error', text: error.message } : { kind: 'success', text: 'Password updated.' });
  };

  return (
    <div className="max-w-xl space-y-8">
      <PageHeader title="Profile & account" />
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      <dl className="card grid grid-cols-2 gap-2 text-sm">
        <dt className="text-mist">Affiliate ID</dt><dd className="font-mono">{affiliate?.public_id}</dd>
        <dt className="text-mist">Email</dt><dd>{profile?.email}</dd>
        <dt className="text-mist">Affiliate status</dt><dd>{affiliate && <StatusBadge status={affiliate.status} />}</dd>
        <dt className="text-mist">Applied</dt><dd>{formatDate(affiliate?.application_date)}</dd>
        <dt className="text-mist">Payout method</dt><dd>{affiliate?.payout_method === 'stripe_connect' ? (affiliate.stripe_payouts_enabled ? 'Stripe (enabled)' : 'Stripe (setup incomplete)') : affiliate?.payout_method === 'manual' ? `Manual · ${affiliate.payout_email}` : 'Not set up'}</dd>
      </dl>
      <form className="space-y-4" onSubmit={save}>
        <Field label="Full name" htmlFor="pn"><input id="pn" className="input" value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Website or social profile" htmlFor="pw"><input id="pw" className="input" value={website} onChange={(e) => setWebsite(e.target.value)} /></Field>
        <Field label="Primary channel" htmlFor="pc">
          <select id="pc" className="input" value={channel} onChange={(e) => setChannel(e.target.value)}>
            <option value="">—</option>
            {PROMO_CHANNELS.map((c) => <option key={c} value={c}>{c.replace(/_/g, ' ')}</option>)}
          </select>
        </Field>
        <button className="btn-primary">Save profile</button>
      </form>
      <div className="card space-y-2">
        <h2 className="h2">Payout details</h2>
        <p className="muted">Choose between bank deposits through Stripe or payment to your PayPal email.</p>
        <Link className="btn-secondary" to="/dashboard/payouts">Manage payouts</Link>
      </div>
      <div className="card space-y-3">
        <h2 className="h2">Email notifications</h2>
        <label className="flex items-start gap-3 text-sm">
          <input type="checkbox" className="mt-1 h-4 w-4" checked={emails} onChange={(e) => void toggleEmails(e.target.checked)} />
          <span><span className="block font-medium text-white">Commission activity emails</span>
            <span className="text-mist">New commissions, reversals and payout confirmations. Account emails (approval, security) are always sent. Your dashboard notifications are not affected.</span></span>
        </label>
      </div>
      <div className="card space-y-2">
        <h2 className="h2">Change password</h2>
        <input type="password" className="input" aria-label="New password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} />
        <button className="btn-secondary" onClick={() => void changePassword()}>Update password</button>
      </div>
    </div>
  );
}
