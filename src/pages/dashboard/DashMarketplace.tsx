import { MarketplaceBrowser } from '../../components/MarketplaceBrowser';
import { PageHeader } from '../../components/ui';

export default function DashMarketplace() {
  return (
    <div>
      <PageHeader title="Browse offers" />
      <MarketplaceBrowser />
    </div>
  );
}
