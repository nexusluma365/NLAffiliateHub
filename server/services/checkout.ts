import type Stripe from 'stripe';
import { checkoutRequestSchema } from '../../shared/schemas';
import { sanitizeReferralId } from '../../shared/referral';
import type { Deps } from '../deps';
import { AppError, badRequest, notFound, tooManyRequests } from '../errors';

export interface CheckoutResult {
  url: string;
  sessionId: string;
}

/**
 * Creates a Stripe Checkout Session. The price ALWAYS comes from the approved product
 * record; any client-sent amount is ignored. The Rewardful referral UUID (from
 * `Rewardful.referral` in the browser) is forwarded as `client_reference_id`, which is
 * Rewardful's documented Stripe Checkout integration. It is omitted when blank because
 * Stripe rejects an empty client_reference_id.
 */
export async function createCheckoutSession(deps: Deps, rawInput: unknown, clientKey: string): Promise<CheckoutResult> {
  if (!(await deps.repo.rateLimit(`checkout:${clientKey}`, 20, 600))) throw tooManyRequests();

  const parsed = checkoutRequestSchema.safeParse(rawInput);
  if (!parsed.success) throw badRequest('Invalid checkout request.');
  const { slug, referral, affiliate, email } = parsed.data;

  const product = await deps.repo.getProductBySlug(slug);
  if (!product || product.status !== 'published') throw notFound('This product is not available.');
  if (product.is_sample) throw new AppError(409, 'sample_product', 'This is a sample listing and cannot be purchased.');

  const lineItem = await resolveLineItem(deps, product);
  const referralId = sanitizeReferralId(referral);
  // Only meaningful together with a referral; Rewardful later confirms or corrects it.
  const affiliateHint = referralId ? sanitizeReferralId(affiliate) : null;
  const base = deps.config.appBaseUrl.replace(/\/$/, '');

  const params: Stripe.Checkout.SessionCreateParams = {
    mode: 'payment',
    line_items: [lineItem],
    customer_creation: 'always',
    ...(email ? { customer_email: email } : {}),
    ...(referralId ? { client_reference_id: referralId } : {}),
    success_url: `${base}/checkout/success?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${base}/checkout/cancel?product=${encodeURIComponent(product.slug)}`,
    metadata: {
      product_id: product.id,
      product_slug: product.slug,
      expected_amount_cents: String(product.price_cents),
      ...(referralId ? { rewardful_referral: referralId } : {}),
      ...(affiliateHint ? { rewardful_affiliate: affiliateHint } : {}),
    },
    payment_intent_data: {
      metadata: { product_id: product.id },
    },
    allow_promotion_codes: false,
  };

  const session = await deps.stripe.createCheckoutSession(params);
  if (!session.url) throw new AppError(502, 'checkout_unavailable', 'Checkout is temporarily unavailable.');
  deps.logger.info('checkout session created', { productId: product.id, sessionId: session.id, referred: Boolean(referralId) });
  return { url: session.url, sessionId: session.id };
}

async function resolveLineItem(
  deps: Deps,
  product: { id: string; name: string; short_description: string; price_cents: number; currency: string; checkout_configuration_id: string | null; image_url: string | null },
): Promise<Stripe.Checkout.SessionCreateParams.LineItem> {
  if (product.checkout_configuration_id) {
    // A configured Stripe Price must agree exactly with the approved product price.
    const price = await deps.stripe.retrievePrice(product.checkout_configuration_id);
    if (!price.active || price.type !== 'one_time' || price.unit_amount !== product.price_cents || price.currency !== product.currency) {
      deps.logger.error('stripe price mismatch', { productId: product.id, priceId: price.id });
      throw new AppError(409, 'price_mismatch', 'This product is temporarily unavailable.');
    }
    return { price: price.id, quantity: 1 };
  }
  return {
    quantity: 1,
    price_data: {
      currency: product.currency,
      unit_amount: product.price_cents,
      product_data: {
        name: product.name,
        ...(product.short_description ? { description: product.short_description.slice(0, 500) } : {}),
        ...(product.image_url ? { images: [product.image_url] } : {}),
        metadata: { product_id: product.id },
      },
    },
  };
}
