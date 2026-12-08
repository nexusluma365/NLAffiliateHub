import { Link } from 'react-router-dom';
import { useSeo } from '../../lib/seo';

export default function NotFound() {
  useSeo({ title: 'Page not found', noindex: true });
  return (
    <div className="py-20 text-center">
      <p className="eyebrow">404</p>
      <h1 className="display mt-4 text-5xl">Lost in space.</h1>
      <p className="mt-4 text-mist">The page you're looking for doesn't exist.</p>
      <div className="mt-8 flex justify-center gap-3"><Link to="/" className="btn-primary">Go home</Link><Link to="/marketplace" className="btn-secondary">Browse marketplace</Link></div>
    </div>
  );
}
