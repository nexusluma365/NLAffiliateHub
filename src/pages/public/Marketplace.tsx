import { MarketplaceBrowser } from '../../components/MarketplaceBrowser';
import { PublicPage } from '../../components/layouts';
import { useSeo } from '../../lib/seo';

export default function Marketplace() {
  useSeo({ title: 'Affiliate Marketplace — Discover. Promote. Earn.', description: 'Browse curated digital products, compare commission terms, and get a tracked promotional link for each offer.', path: '/marketplace' });
  return (
    <PublicPage>
      <header className="mb-10 max-w-3xl">
        <p className="eyebrow">Affiliate marketplace</p>
        <h1 className="display mt-4 text-4xl sm:text-5xl lg:text-6xl">Discover. Promote. <span className="gradient-text">Earn.</span></h1>
        <p className="mt-5 text-base leading-relaxed text-mist md:text-lg">Browse digital products across multiple industries. Find the right fit for your audience, access promotional resources, and earn commissions on qualifying sales.</p>
      </header>
      <MarketplaceBrowser showFilters={false} />
    </PublicPage>
  );
}
