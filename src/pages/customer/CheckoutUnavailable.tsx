import { Link, useSearchParams } from 'react-router-dom';
import { useSeo } from '../../lib/seo';

const MESSAGES: Record<string, string> = {
  not_found: 'This product is not available right now. If you are the seller: publish it first (Admin → Products → Review & Publish).',
  sample_product: 'This is a sample listing and cannot be purchased.',
  price_mismatch: 'Checkout for this product is temporarily paused while its price is updated.',
  rate_limited: 'Too many checkout attempts. Please wait a minute and try again.',
};

/** Where /buy/<slug> sends buyers when checkout cannot start — never a dead end or a raw error. */
export default function CheckoutUnavailable() {
  useSeo({ title: 'Checkout unavailable', noindex: true });
  const [params] = useSearchParams();
  const slug = params.get('product');
  const safeSlug = slug && /^[a-z0-9-]{1,80}$/.test(slug) ? slug : null;
  const reason = MESSAGES[params.get('reason') ?? ''] ?? 'Secure checkout is temporarily unavailable. You have not been charged.';
  return (
    <div className="mx-auto max-w-lg space-y-5 py-6">
      <h1 className="display text-3xl sm:text-4xl">Checkout unavailable</h1>
      <p className="text-mist">{reason}</p>
      <div className="flex flex-wrap gap-3">
        {safeSlug && <a className="btn-primary" href={`/pay/${safeSlug}`}>Try again</a>}
        <Link className="btn-secondary" to="/contact">Contact support</Link>
      </div>
    </div>
  );
}
