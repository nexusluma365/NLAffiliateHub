// Publication gate. A product reaches the marketplace only when every check passes.
import { defaultSalesPageUrl } from '../../shared/referral';
import { estimateCommissionCents, formatMoney } from '../../shared/money';
import type { Deps } from '../deps';
import { baseUrl } from '../deps';
import { notFound } from '../errors';
import type { Product } from '../repo/types';
import { productIsPromotable } from './affiliates';
import { approvedHosts } from './domains';
import { normaliseDomain } from '../../shared/urls';

export interface Check {
  key: 'required_fields' | 'license' | 'checkout' | 'tracking' | 'thank_you_page' | 'deliverables' | 'not_sample';
  ok: boolean;
  message: string;
}

// The transformation statement and long description are optional: pages fall back to the short description.
const REQUIRED: (keyof Product)[] = [
  'name',
  'slug',
  'short_description',
  'category_id',
  'image_url',
];

/** Products Nexus Luma created itself need no third-party license document. */
export const OWNED_LICENSE_TYPE = 'owned';

/** Things publishing sets up by itself so the admin never has to: ownership and page domains. */
export interface PublishFixes { markOwned: boolean; approveDomains: string[] }

export async function validateForPublish(deps: Deps, productId: string): Promise<{ product: Product; checks: Check[]; ok: boolean; fixes: PublishFixes }> {
  const product = await deps.repo.getProductById(productId);
  if (!product) throw notFound('Product not found.');
  const checks: Check[] = [];
  const fixes: PublishFixes = { markOwned: false, approveDomains: [] };
  const hosts = await approvedHosts(deps);
  // An https page on a domain that is not approved yet is approved automatically on publish.
  const pageDomain = (url: string | null | undefined): { ok: true; pending?: string } | { ok: false } => {
    const host = url ? normaliseDomain(url) : null;
    if (!host || !/^https:\/\//i.test(url!.trim())) return { ok: false };
    if (hosts.includes(host)) return { ok: true };
    if (!fixes.approveDomains.includes(host)) fixes.approveDomains.push(host);
    return { ok: true, pending: host };
  };

  // 1. Required information
  const missing = REQUIRED.filter((k) => product[k] === null || product[k] === undefined || String(product[k]).trim() === '');
  const commissionOk = product.commission_value > 0;
  checks.push({
    key: 'required_fields',
    ok: missing.length === 0 && product.price_cents > 0 && commissionOk,
    message:
      missing.length || !commissionOk
        ? `Missing: ${[...missing, ...(commissionOk ? [] : ['commission_value'])].join(', ')}`
        : 'All required product information is present.',
  });

  checks.push({ key: 'not_sample', ok: !product.is_sample, message: product.is_sample ? 'Sample listings cannot be published as real products.' : 'Not a sample listing.' });

  // 2. License: a verified third-party license, or owned by Nexus Luma (set automatically on publish).
  const license = await deps.repo.getLicense(product.id);
  const owned = license?.license_type === OWNED_LICENSE_TYPE && license.verification_status === 'verified';
  const thirdParty = !owned && Boolean(license && license.verification_status === 'verified' && license.license_document_key && license.supplier_name && license.license_type);
  if (!owned && !thirdParty) fixes.markOwned = true;
  checks.push({
    key: 'license',
    ok: true,
    message: owned ? 'Owned by Nexus Luma.' : thirdParty ? 'Commercial license verified with document on file.'
      : 'Will be recorded as owned by Nexus Luma when you publish.',
  });

  // 3. Checkout configuration
  checks.push(await checkCheckout(deps, product));

  // 4. Affiliate tracking configuration
  const page = product.sales_page_url ? pageDomain(product.sales_page_url) : { ok: true as const };
  if (!page.ok) {
    checks.push({ key: 'tracking', ok: false, message: 'The sales page address must start with https://. Or leave it empty to use the hosted sales page.' });
  } else {
    // Check as if the page's domain were already approved; publishing approves it.
    checks.push(await checkTracking(deps, product, fixes.approveDomains));
    if ('pending' in page && page.pending) checks[checks.length - 1].message += ` ${page.pending} will be approved automatically when you publish.`;
  }

  // 4b. Thank-you page (optional): must be an https URL on an approved domain
  if (product.thank_you_page_url) {
    const ok = pageDomain(product.thank_you_page_url).ok;
    checks.push({ key: 'thank_you_page', ok, message: ok
      ? `After payment, customers are sent to ${product.thank_you_page_url} with a secure download link.`
      : 'The thank-you page address must start with https://. Or leave it empty to use the hosted thank-you and download page.' });
  } else {
    checks.push({ key: 'thank_you_page', ok: true, message: 'No external thank-you page: customers use the hosted thank-you and download page.' });
  }

  // 5. Deliverable files exist in private storage
  const deliverables = await deps.repo.listAssets(product.id, 'deliverable');
  let deliverablesOk = deliverables.length > 0;
  let delivMsg = deliverablesOk ? `${deliverables.length} deliverable file(s) confirmed in storage.` : 'Upload at least one deliverable file.';
  for (const a of deliverables) {
    try {
      const head = await deps.storage.head('private', a.storage_key);
      if (!head || head.size !== a.file_size) {
        deliverablesOk = false;
        delivMsg = `File ${a.file_name} is missing or changed in storage.`;
        break;
      }
    } catch (err) {
      deliverablesOk = false;
      delivMsg = `Could not verify ${a.file_name} in storage: ${(err as Error).message}`;
      break;
    }
  }
  checks.push({ key: 'deliverables', ok: deliverablesOk, message: delivMsg });

  return { product, checks, ok: checks.every((c) => c.ok), fixes };
}

async function checkCheckout(deps: Deps, product: Product): Promise<Check> {
  if (product.price_cents < 50) return { key: 'checkout', ok: false, message: 'Price is below the Stripe minimum.' };
  if (!product.checkout_configuration_id) {
    try {
      await deps.stripe.ping();
    } catch (err) {
      return { key: 'checkout', ok: false, message: `Stripe is not reachable with the configured key: ${(err as Error).message}` };
    }
    return { key: 'checkout', ok: true, message: 'Checkout will charge the approved product price (server-side price data).' };
  }
  try {
    const price = await deps.stripe.retrievePrice(product.checkout_configuration_id);
    const ok = price.active && price.type === 'one_time' && price.unit_amount === product.price_cents && price.currency === product.currency;
    return {
      key: 'checkout',
      ok,
      message: ok ? `Stripe price ${price.id} matches the product price.` : `Stripe price ${price.id} must be an active one-time price of exactly ${product.price_cents} ${product.currency}.`,
    };
  } catch (err) {
    return { key: 'checkout', ok: false, message: `Stripe price could not be retrieved: ${(err as Error).message}` };
  }
}

async function checkTracking(deps: Deps, product: Product, pendingDomains: string[] = []): Promise<Check> {
  const promotable = await productIsPromotable(deps, { ...product, status: 'published', is_sample: false }, pendingDomains);
  if (!promotable.ok) return { key: 'tracking', ok: false, message: promotable.reason };
  const commission = estimateCommissionCents(product.price_cents, product.commission_type, product.commission_value);
  if (commission <= 0) return { key: 'tracking', ok: false, message: 'Set a commission greater than zero.' };
  if (commission >= product.price_cents) return { key: 'tracking', ok: false, message: 'The commission must be less than the product price.' };
  const page = product.sales_page_url ?? defaultSalesPageUrl(baseUrl(deps), product.slug);
  return {
    key: 'tracking',
    ok: true,
    message: `Affiliate links (/go/${product.slug}?ref=…) go to ${page}; its Buy Now button should link to the Pay URL /pay/${product.slug}. Pays ${formatMoney(commission, product.currency)} per full-price sale.`,
  };
}

export async function publishProduct(deps: Deps, actorUserId: string, productId: string) {
  const result = await validateForPublish(deps, productId);
  if (!result.ok) {
    await deps.repo.audit(actorUserId, 'product.publish_rejected', 'products', productId, { checks: result.checks.filter((c) => !c.ok) });
    return { published: false as const, checks: result.checks };
  }
  if (result.fixes.markOwned) {
    await deps.repo.markLicenseOwned(productId);
    await deps.repo.audit(actorUserId, 'product.license_marked_owned', 'products', productId);
  }
  for (const domain of result.fixes.approveDomains) {
    await deps.repo.approveDomain(domain, `Sales page for ${result.product.name}`);
    await deps.repo.audit(actorUserId, 'domain.approved', 'approved_domains', domain, { product_id: productId });
  }
  await deps.repo.setProductStatus(productId, 'published');
  await deps.repo.audit(actorUserId, 'product.published', 'products', productId);
  return { published: true as const, checks: result.checks };
}

/**
 * Remove a product. Never-sold products are deleted. Products with any sales history (orders,
 * checkouts, affiliate clicks or commissions) are archived instead: they leave the marketplace and
 * their Pay URL stops selling, while financial and affiliate records stay intact.
 */
export async function removeProduct(deps: Deps, actorUserId: string, productId: string): Promise<{ outcome: 'deleted' | 'archived' }> {
  const product = await deps.repo.getProductById(productId);
  if (!product) throw notFound('Product not found.');
  if (await deps.repo.productHasHistory(productId)) {
    if (product.status !== 'archived') await deps.repo.setProductStatus(productId, 'archived');
    await deps.repo.audit(actorUserId, 'product.archived', 'products', productId, { reason: 'remove requested; product has sales history' });
    return { outcome: 'archived' };
  }
  await deps.repo.deleteProduct(productId);
  await deps.repo.audit(actorUserId, 'product.deleted', 'products', productId, { name: product.name, slug: product.slug });
  return { outcome: 'deleted' };
}
