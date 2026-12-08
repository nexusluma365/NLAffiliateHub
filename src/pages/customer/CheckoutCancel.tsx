import { Link, useSearchParams } from 'react-router-dom';
import { useSeo } from '../../lib/seo';

export default function CheckoutCancel() {
  useSeo({ title: 'Checkout canceled', noindex: true });
  const [params] = useSearchParams();
  const slug = params.get('product');
  const safeSlug = slug && /^[a-z0-9-]{1,80}$/.test(slug) ? slug : null;
  return (
    <div className="mx-auto max-w-lg space-y-5 py-6">
      <h1 className="display text-3xl sm:text-4xl">Checkout canceled</h1>
      <p className="text-mist">No payment was taken.</p>
      {safeSlug ? <Link className="btn-primary" to={`/offer/${safeSlug}`}>Return to the offer</Link> : <Link className="btn-secondary" to="/">Home</Link>}
    </div>
  );
}
