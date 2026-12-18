// Publication gate. A product reaches the marketplace only when every check passes.
import { defaultSalesPageUrl } from '../../shared/referral';
import { estimateCommissionCents, formatMoney } from '../../shared/money';
import type { Deps } from '../deps';
import { baseUrl } from '../deps';
import { notFound } from '../errors';
import type { Product } from '../repo/types';
import { productIsPromotable } from './affiliates';
import { isApprovedDestination } from './domains';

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

export async function validateForPublish(deps: Deps, productId: string): Promise<{ product: Product; checks: Check[]; ok: boolean }> {
  const product = await deps.repo.getProductById(productId);
  if (!product) throw notFound('Product not found.');
  const checks: Check[] = [];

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

  // 2. License verification
  const license = await deps.repo.getLicense(product.id);
  const owned = license?.license_type === OWNED_LICENSE_TYPE && license.verification_status === 'verified';
  const licenseOk = owned || Boolean(license && license.verification_status === 'verified' && license.license_document_key && license.supplier_name && license.license_type);
  checks.push({
    key: 'license',
    ok: licenseOk,
    message: owned ? 'Owned by Nexus Luma.' : licenseOk ? 'Commercial license verified with document on file.'
      : 'Mark the product as owned by Nexus Luma, or verify a third-party license (supplier, type and document).',
  });

  // 3. Checkout configuration
  checks.push(await checkCheckout(deps, product));

  // 4. Affiliate tracking configuration
  checks.push(await checkTracking(deps, product));

  // 4b. Thank-you page (optional): must be an https URL on an approved domain
  if (product.thank_you_page_url) {
    const ok = await isApprovedDestination(deps, product.thank_you_page_url);
    checks.push({ key: 'thank_you_page', ok, message: ok
      ? `After payment, customers are sent to ${product.thank_you_page_url} with a secure download link.`
      : 'The thank-you page must be an https URL on an approved domain (Admin → Settings → Approved domains).' });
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

  return { product, checks, ok: checks.every((c) => c.ok) };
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

async function checkTracking(deps: Deps, product: Product): Promise<Check> {
  const promotable = await productIsPromotable(deps, { ...product, status: 'published', is_sample: false });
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
