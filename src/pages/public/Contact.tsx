import { useState } from 'react';
import { Alert, Field } from '../../components/ui';
import { api } from '../../lib/api';
import { useSeo } from '../../lib/seo';

export default function Contact() {
  useSeo({ title: 'Contact & Support', description: 'Questions about the Nexus Luma affiliate program or a purchase? Contact our team.', path: '/contact' });
  const [f, setF] = useState({ name: '', email: '', message: '', company: '' });
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setState('sending');
    setError(null);
    try {
      await api('/api/contact', { body: f, auth: false });
      setState('sent');
    } catch (err) {
      setError((err as Error).message);
      setState('idle');
    }
  };
  const support = import.meta.env.VITE_SUPPORT_EMAIL;
  return (
    <div className="mx-auto max-w-lg">
      <p className="eyebrow">Support</p>
      <h1 className="display mt-3 text-4xl">Contact & support</h1>
      {support && <p className="muted mt-1">Or email <a className="underline" href={`mailto:${support}`}>{support}</a>.</p>}
      {state === 'sent' ? (
        <div className="mt-6"><Alert kind="success">Thanks — we’ll reply by email.</Alert></div>
      ) : (
        <form className="card mt-8 space-y-5 p-6" onSubmit={submit}>
          {error && <Alert kind="error">{error}</Alert>}
          <Field label="Name" htmlFor="name"><input id="name" className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required /></Field>
          <Field label="Email" htmlFor="cemail"><input id="cemail" type="email" className="input" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required /></Field>
          <Field label="Message" htmlFor="message"><textarea id="message" rows={6} className="input" value={f.message} onChange={(e) => setF({ ...f, message: e.target.value })} required /></Field>
          <div className="hidden" aria-hidden><label>Company<input tabIndex={-1} autoComplete="off" value={f.company} onChange={(e) => setF({ ...f, company: e.target.value })} /></label></div>
          <button className="btn-primary w-full" disabled={state === 'sending'}>Send message</button>
        </form>
      )}
    </div>
  );
}
