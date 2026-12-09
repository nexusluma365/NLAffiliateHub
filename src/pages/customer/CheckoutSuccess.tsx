// Visiting this page never fulfils anything: access is granted only by the verified Stripe webhook.
// The Stripe session id in the URL (known only to the buyer) lets the page open the download directly
// for 24 hours; after that the emailed link or /order/recover is used.
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useSeo } from '../../lib/seo';
import { Alert, Spinner } from '../../components/ui';
import { api } from '../../lib/api';
import { DownloadPanel } from './OrderDownload';

interface Status { found: boolean; known?: boolean; paymentStatus?: string; fulfillmentStatus?: string; productName?: string | null; orderId?: string | null }

const SUPPORT = import.meta.env.VITE_SUPPORT_EMAIL as string | undefined;

export default function CheckoutSuccess() {
  useSeo({ title: 'Order confirmation', noindex: true });
  const [params] = useSearchParams();
  const sessionId = params.get('session_id') ?? '';
  // Issued by /api/checkout/complete after the server verified the payment with Stripe.
  const [accessToken] = useState(() => params.get('access') ?? undefined);
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [slow, setSlow] = useState(false);
  const [resent, setResent] = useState(false);

  useEffect(() => {
    let tries = 0;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const s = await api<Status>(`/api/order-status?session_id=${encodeURIComponent(sessionId)}`, { auth: false });
        setStatus(s);
        const waiting = !s.found || (s.fulfillmentStatus === 'pending' && s.paymentStatus !== 'failed');
        if (waiting) {
          tries++;
          if (tries > 10) setSlow(true);
          // Poll quickly at first, then back off; keep going for ~10 minutes (delayed webhooks are normal).
          if (tries < 60) timer = setTimeout(poll, tries < 10 ? 2000 : 10_000);
        }
      } catch (e) {
        // Network blips: keep trying rather than showing a false failure.
        tries++;
        if (tries < 60) timer = setTimeout(poll, 5000);
        else setError((e as Error).message);
      }
    };
    if (sessionId) void poll();
    else setError('This confirmation link is incomplete. Check your email for your download link.');
    return () => clearTimeout(timer);
  }, [sessionId]);

  const resend = async () => {
    await api('/api/order/resend', { body: { sessionId }, auth: false }).catch(() => {});
    setResent(true);
  };

  const fulfilled = status?.found && status.fulfillmentStatus === 'fulfilled';
  return (
    <div className="mx-auto max-w-xl space-y-5 py-6">
      <h1 className="display text-3xl sm:text-4xl">Thank you for your order</h1>
      {error && <Alert kind="error">{error}</Alert>}
      {!error && !status && <Spinner label="Confirming your payment…" />}
      {status && !status.found && !error && (
        <div className="space-y-3">
          <Spinner label="Waiting for payment confirmation from Stripe…" />
          {slow && <Alert kind="info">This is taking longer than usual, but your payment is not lost. As soon as Stripe confirms it, we email your download link{status.known ? '' : ' to the address you used at checkout'}. You can safely close this page.</Alert>}
        </div>
      )}
      {status?.found && status.paymentStatus === 'pending' && (
        <Alert kind="info">Your payment is processing (some payment methods take a few days). We'll email your download link as soon as it is confirmed. You have not been charged twice.</Alert>
      )}
      {status?.found && status.paymentStatus === 'failed' && <Alert kind="error">The payment did not complete, so you have not been charged. You can return to the offer and try again.</Alert>}
      {fulfilled && (
        <>
          <Alert kind="success">Payment confirmed{status?.productName ? ` for ${status.productName}` : ''}. A download link has also been emailed to you.</Alert>
          {accessToken ? <DownloadPanel credentials={{ accessToken }} /> : status?.orderId && <DownloadPanel orderId={status.orderId} credentials={{ sessionId }} />}
          {resent
            ? <Alert kind="info">If the order is eligible, a fresh link has been sent to the purchase email. Older links stop working.</Alert>
            : <button className="btn-secondary" onClick={() => void resend()}>Didn’t get the email? Send a new link</button>}
        </>
      )}
      <p className="text-sm text-mist">
        Need help? {SUPPORT ? <a className="underline" href={`mailto:${SUPPORT}`}>{SUPPORT}</a> : <Link className="underline" to="/contact">Contact support</Link>} · Lost your link later? <Link className="underline" to="/order/recover">Recover your downloads</Link>
      </p>
    </div>
  );
}
