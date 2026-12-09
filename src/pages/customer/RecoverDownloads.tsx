import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Alert, Field } from '../../components/ui';
import { api } from '../../lib/api';
import { useSeo } from '../../lib/seo';

/** Lost-link recovery: fresh download links are emailed to the purchase address only. */
export default function RecoverDownloads() {
  useSeo({ title: 'Recover your downloads', noindex: true });
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api('/api/order/recover', { body: { email }, auth: false });
      setDone(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-lg space-y-5 py-6">
      <h1 className="display text-3xl sm:text-4xl">Recover your downloads</h1>
      <p className="text-mist">Enter the email address you used at checkout. If it matches a purchase, we'll email fresh download links to that address. Older links stop working.</p>
      {done ? (
        <Alert kind="success">If that email has purchases, new download links are on their way. Check your inbox (and spam folder) in a few minutes.</Alert>
      ) : (
        <form className="space-y-4" onSubmit={(e) => void submit(e)}>
          <Field label="Purchase email" htmlFor="re"><input id="re" type="email" className="input" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
          {error && <Alert kind="error">{error}</Alert>}
          <button className="btn-primary" disabled={busy} aria-busy={busy}>{busy ? 'Sending…' : 'Email my download links'}</button>
        </form>
      )}
      <p className="text-sm text-mist">Still stuck? <Link className="underline" to="/contact">Contact support</Link> with your purchase email.</p>
    </div>
  );
}
