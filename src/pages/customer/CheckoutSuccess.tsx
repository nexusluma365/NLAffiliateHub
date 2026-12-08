// Visiting this page never fulfils anything: access is granted only by the verified Stripe webhook.
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useSeo } from '../../lib/seo';
import { Alert, Spinner } from '../../components/ui';
import { api } from '../../lib/api';

interface Status { found: boolean; paymentStatus?: string; fulfillmentStatus?: string; productName?: string | null }

export default function CheckoutSuccess() {
  useSeo({ title: 'Order confirmation', noindex: true });
  const [params] = useSearchParams();
  const sessionId = params.get('session_id') ?? '';
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [resent, setResent] = useState(false);

  useEffect(() => {
    let tries = 0;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const s = await api<Status>(`/api/order-status?session_id=${encodeURIComponent(sessionId)}`, { auth: false });
        setStatus(s);
        if ((!s.found || s.fulfillmentStatus === 'pending') && tries++ < 20) timer = setTimeout(poll, 3000);
      } catch (e) {
        setError((e as Error).message);
      }
    };
    if (sessionId) void poll();
    else setError('Missing checkout session.');
    return () => clearTimeout(timer);
  }, [sessionId]);

  const resend = async () => {
    await api('/api/order/resend', { body: { sessionId }, auth: false }).catch(() => {});
    setResent(true);
  };

  return (
    <div className="mx-auto max-w-lg space-y-5 py-6">
      <h1 className="display text-3xl sm:text-4xl">Thank you for your order</h1>
      {error && <Alert kind="error">{error}</Alert>}
      {!error && !status && <Spinner label="Confirming your payment…" />}
      {status && !status.found && <Spinner label="Waiting for payment confirmation from Stripe…" />}
      {status?.found && status.fulfillmentStatus === 'pending' && status.paymentStatus === 'pending' && (
        <Alert kind="info">Your payment is processing. We’ll email your download link as soon as it is confirmed.</Alert>
      )}
      {status?.found && status.fulfillmentStatus === 'fulfilled' && (
        <Alert kind="success">Payment confirmed{status.productName ? ` for ${status.productName}` : ''}. Your download link has been emailed to you.</Alert>
      )}
      {status?.found && status.paymentStatus === 'failed' && <Alert kind="error">The payment did not complete. You have not been charged.</Alert>}
      {status?.found && status.fulfillmentStatus === 'fulfilled' && (
        resent ? <Alert kind="info">If the order is eligible, a fresh link has been sent to the purchase email. Older links stop working.</Alert>
               : <button className="btn-secondary" onClick={() => void resend()}>Didn’t get the email? Send a new link</button>
      )}
    </div>
  );
}
