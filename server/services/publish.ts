// Publication gate. A product reaches the marketplace only when every check passes.
import type { Deps } from '../deps';
import { notFound } from '../errors';
import type { Product } from '../repo/types';
import { productIsPromotable } from './affiliates';

export interface Check {
  key: 'required_fields' | 'license' | 'checkout' | 'tracking' | 'deliverables' | 'not_sample';
  ok: boolean;
  message: string;
}

const REQUIRED: (keyof Product)[] = [
  'name',
  'slug',
  'short_description',
  'transformation_description',
  'full_description',
  'category_id',
  'image_url',
  'sales_page_url',
];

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
  const licenseOk = Boolean(license && license.verification_status === 'verified' && license.license_document_key && license.supplier_name && license.license_type);
  checks.push({
    key: 'license',
    ok: licenseOk,
    message: licenseOk ? 'Commercial license verified with document on file.' : 'License must be marked verified, with supplier, type and a license document uploaded.',
  });

  // 3. Checkout configuration
  checks.push(await checkCheckout(deps, product));

  // 4. Affiliate tracking configuration
  checks.push(await checkTracking(deps, product));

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
  const promotable = productIsPromotable(deps, { ...product, status: 'published', is_sample: false });
  if (!promotable.ok) return { key: 'tracking', ok: false, message: promotable.reason };
  const campaignId = product.rewardful_campaign_id ?? deps.config.defaultCampaignId;
  if (!campaignId) return { key: 'tracking', ok: false, message: 'Map the product to a Rewardful campaign (or set REWARDFUL_DEFAULT_CAMPAIGN_ID).' };
  try {
    const c = await deps.rewardful.getCampaign(campaignId);
    let matches: boolean;
    if (c.reward_type === 'percent') {
      matches = product.commission_type === 'percentage' && Math.round(Number(c.commission_percent) * 100) === product.commission_value;
    } else {
      matches =
        product.commission_type === 'fixed' &&
        c.commission_amount_cents === product.commission_value &&
        (c.commission_amount_currency ?? product.currency).toLowerCase() === product.currency;
    }
    return {
      key: 'tracking',
      ok: matches,
      message: matches
        ? `Rewardful campaign "${c.name}" matches the advertised commission.`
        : `Rewardful campaign "${c.name}" pays a different commission than this product advertises. Align them before publishing.`,
    };
  } catch (err) {
    return { key: 'tracking', ok: false, message: `Rewardful campaign ${campaignId} could not be verified: ${(err as Error).message}` };
  }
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
