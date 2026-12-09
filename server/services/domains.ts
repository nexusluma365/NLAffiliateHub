// Hosts allowed for sales pages, thank-you pages and post-payment redirects:
// the site's own host + SALES_PAGE_HOSTS (env) + domains approved by an admin (approved_domains table).
import { isApprovedUrl } from '../../shared/urls';
import type { Deps } from '../deps';

export async function approvedHosts(deps: Deps): Promise<string[]> {
  let fromDb: string[] = [];
  try {
    fromDb = await deps.repo.listApprovedDomains();
  } catch (err) {
    deps.logger.warn('approved domains unavailable; using configured hosts only', { err });
  }
  return [...new Set([...deps.config.salesPageHosts, ...fromDb.map((d) => d.toLowerCase())])];
}

export async function isApprovedDestination(deps: Deps, url: string | null | undefined): Promise<boolean> {
  return isApprovedUrl(url, await approvedHosts(deps));
}
