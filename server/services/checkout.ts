import { createHash } from 'node:crypto';
import type Stripe from 'stripe';
import { checkoutRequestSchema } from '../../shared/schemas';
import { defaultSalesPageUrl, readVisitorCookie } from '../../shared/referral';
import { isApprovedUrl } from '../../shared/urls';
import { approvedHosts } from './domains';
import { isBot, verifyClickParam } from './tracking';
import type { Deps } from '../deps';
import { baseUrl } from '../deps';
import { AppError, ProviderError, badRequest, notFound, tooManyRequests } from '../errors';
import type { Product } from '../repo/types';

export interface CheckoutResult {
  /** Stripe-hosted checkout page (hosted mode). */
  url: string | null;
  sessionId: string;
  /** For Stripe Embedded Checkout on our own /checkout/<slug> page. */
  clientSecret?: string | null;
}

export interface CheckoutOptions {
  /** Create an Embedded Checkout session (form shown on our own page) instead of a Stripe-hosted page. */
  embedded?: boolean;
}

export interface CheckoutContext {
  clientKey: string;
  /** Raw Cookie header of the request (carries the first-party visitor id). */
  cookieHeader: string | null;
}

/**
 * Creates (or, for a repeated submission, returns) the Stripe Checkout Session for one product.
 *
 * Trust model: the browser only sends the product slug, an optional click id and an optional email.
 * The price, currency, commission rate and the referring affiliate are all resolved on the server
 * from the database and stored in a checkout snapshot BEFORE the customer pays. The Stripe webhook
 * later reads that snapshot, so neither the URL nor the request body can change who is credited or
 * how much they earn.
 */
export async function createCheckoutSession(deps: Deps, rawInput: unknown, ctx: CheckoutContext, opts: CheckoutOptions = {}): Promise<CheckoutResult> {
  const embedded = Boolean(opts.embedded);
  if (!(await deps.repo.rateLimit(`checkout:${ctx.clientKey}`, 20, 600))) throw tooManyRequests();

  const parsed = checkoutRequestSchema.safeParse(rawInput);
  if (!parsed.success) throw badRequest('Invalid checkout request.');
  const { slug, email, requestId } = parsed.data;

  const product = await deps.repo.getProductBySlug(slug);
  if (!product || product.status !== 'published') throw notFound('This product is not available.');
  if (product.is_sample) throw new AppError(409, 'sample_product', 'This is a sample listing and cannot be purchased.');

  // Attribution: last eligible click for THIS product from this browser (cookie) or the click id on the sales page.
  const visitorId = readVisitorCookie(ctx.cookieHeader);
  // Only click ids signed by /go are accepted; the click is then re-validated against the database.
  const clickId = parsed.data.clickId ? verifyClickParam(parsed.data.clickId, deps.config.ipHashSecret) : null;
  const referral = visitorId || clickId ? await deps.repo.resolveReferral(product.id, visitorId, clickId) : null;

  // Duplicate-submission protection: the same Buy press (requestId) from the same client always maps to one
  // checkout snapshot and one Stripe session (Stripe idempotency key), so a double click never creates two.
  const idempotencyKey = createHash('sha256')
    .update([ctx.clientKey, product.id, requestId ?? `${Date.now()}:${Math.random()}`, referral?.click_id ?? '', email ?? '', embedded ? 'embedded' : ''].join('|'))
    .digest('hex');

  const { checkout, created } = await deps.repo.createCheckout({
    idempotency_key: idempotencyKey,
    stripe_checkout_session_id: null,
    checkout_url: null,
    product_id: product.id,
    affiliate_id: referral?.affiliate_id ?? null,
    click_id: referral?.click_id ?? null,
    unit_amount_cents: product.price_cents,
    currency: product.currency,
    commission_type: product.commission_type,
    commission_value: product.commission_value,
    status: 'creating',
    last_error: null,
    expires_at: null,
  });
  if (!created && checkout.stripe_checkout_session_id && checkout.status === 'open') {
    if (!embedded && checkout.checkout_url) return { url: checkout.checkout_url, sessionId: checkout.stripe_checkout_session_id };
    if (embedded) {
      const existing = await deps.stripe.retrieveCheckoutSession(checkout.stripe_checkout_session_id);
      if (existing.status === 'open' && existing.client_secret) return { url: null, sessionId: existing.id, clientSecret: existing.client_secret };
    }
  }

  const lineItem = await resolveLineItem(deps, product);
  const base = baseUrl(deps);
  const params: Stripe.Checkout.SessionCreateParams = {
    mode: 'payment',
    line_items: [lineItem],
    customer_creation: 'always',
    ...(email ? { customer_email: email } : {}),
    client_reference_id: checkout.id,
    // Stripe returns here; the server verifies the session before sending the buyer to the thank-you page.
    ...(embedded
      ? { ui_mode: 'embedded' as const, return_url: `${base}/api/checkout/complete?session_id={CHECKOUT_SESSION_ID}` }
      : { success_url: `${base}/api/checkout/complete?session_id={CHECKOUT_SESSION_ID}`, cancel_url: await cancelUrl(deps, product) }),
    metadata: {
      checkout_id: checkout.id,
      product_id: product.id,
      product_slug: product.slug,
      expected_amount_cents: String(product.price_cents),
      ...(checkout.affiliate_id ? { affiliate_id: checkout.affiliate_id } : {}),
      ...(checkout.click_id ? { click_id: checkout.click_id } : {}),
    },
    payment_intent_data: {
      metadata: { product_id: product.id, checkout_id: checkout.id },
    },
    allow_promotion_codes: false,
    ...(deps.config.automaticTax ? { automatic_tax: { enabled: true }, billing_address_collection: 'required' as const } : {}),
  };

  let session: { id: string; url: string | null; expires_at?: number | null; client_secret?: string | null };
  try {
    session = await deps.stripe.createCheckoutSession(params, `checkout:${checkout.id}`);
  } catch (err) {
    // Only the request that created this checkout records the failure: a concurrent duplicate press that hits
    // Stripe's "idempotency key in use" error must not overwrite the first request's successful session.
    if (created) await deps.repo.updateCheckout(checkout.id, { status: 'failed', last_error: (err as Error).message.slice(0, 500) });
    deps.logger.error('stripe checkout session failed', { productId: product.id, err });
    throw new ProviderError('stripe', null, (err as Error).message, true);
  }
  if (embedded ? !session.client_secret : !session.url) throw new AppError(502, 'checkout_unavailable', 'Checkout is temporarily unavailable.');
  await deps.repo.updateCheckout(checkout.id, {
    stripe_checkout_session_id: session.id,
    checkout_url: session.url,
    status: 'open',
    last_error: null,
    expires_at: session.expires_at ? new Date(session.expires_at * 1000).toISOString() : null,
  });
  deps.logger.info('checkout session created', { productId: product.id, checkoutId: checkout.id, sessionId: session.id, referred: Boolean(checkout.affiliate_id) });
  return { url: session.url, sessionId: session.id, clientSecret: session.client_secret ?? null };
}

async function resolveLineItem(deps: Deps, product: Product): Promise<Stripe.Checkout.SessionCreateParams.LineItem> {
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
      ...(deps.config.automaticTax ? { tax_behavior: 'exclusive' as const } : {}),
      product_data: {
        name: product.name,
        ...(product.short_description ? { description: product.short_description.slice(0, 500) } : {}),
        ...(product.image_url ? { images: [product.image_url] } : {}),
        metadata: { product_id: product.id },
      },
    },
  };
}

/** Where "back" on Stripe Checkout goes: the product's approved sales page, or the hosted cancel page. */
async function cancelUrl(deps: Deps, product: Product): Promise<string> {
  if (product.sales_page_url && isApprovedUrl(product.sales_page_url, await approvedHosts(deps))) {
    const u = new URL(product.sales_page_url);
    u.searchParams.set('nl_checkout', 'canceled');
    return u.toString();
  }
  return `${baseUrl(deps)}/checkout/cancel?product=${encodeURIComponent(product.slug)}`;
}

export interface BuyRequest {
  slug: string;
  url: string;
  method: string;
  headers: Headers;
  clientKey: string;
}

/**
 * GET /pay/<slug>?nlc=<signed click id> — the product's permanent Pay URL (alias /buy/<slug>), for any
 * sales page including external domains. Each call creates a fresh Stripe Checkout Session.
 * A plain top-level navigation: no cross-site cookies, CORS or credentials are needed. The server resolves
 * the product, price, commission and referral itself and redirects (303) to Stripe Checkout. Prices or
 * commission values in the URL are ignored. On any problem the buyer is sent back to a safe page.
 */
export async function buyRedirect(deps: Deps, req: BuyRequest): Promise<string> {
  const base = baseUrl(deps);
  const url = new URL(req.url);
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(req.slug) || req.slug.length > 80) return `${base}/marketplace`;
  // Link-preview bots and prefetches must never create checkout sessions.
  if (isBot(req.method, req.headers)) return defaultSalesPageUrl(base, req.slug);
  const nlc = url.searchParams.get('nlc') ?? undefined;
  const email = url.searchParams.get('email') ?? undefined;
  // On-site checkout page (Stripe Embedded Checkout) when a publishable key is configured.
  if (deps.config.stripePublishableKey) {
    const product = await deps.repo.getProductBySlug(req.slug);
    const reason = !product || product.status !== 'published' ? 'not_found' : product.is_sample ? 'sample_product' : null;
    if (reason) return `${base}/checkout/unavailable?product=${encodeURIComponent(req.slug)}&reason=${reason}`;
    const page = new URL(`${base}/checkout/${req.slug}`);
    if (nlc) page.searchParams.set('nlc', nlc);
    if (email) page.searchParams.set('email', email);
    return page.toString();
  }
  // One session per buyer press: repeated clicks within the same 2-minute window reuse the same checkout.
  const bucket = Math.floor(Date.now() / 120_000);
  const requestId = createHash('sha256').update([req.clientKey, req.slug, nlc ?? '', bucket].join('|')).digest('base64url').slice(0, 32);
  try {
    const { url: stripeUrl } = await createCheckoutSession(
      deps,
      { slug: req.slug, requestId, ...(nlc && /^[0-9a-fA-F-]{36}\.[A-Za-z0-9_-]{10,40}$/.test(nlc) ? { clickId: nlc } : {}), ...(email && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) ? { email } : {}) },
      { clientKey: req.clientKey, cookieHeader: req.headers.get('cookie') },
    );
    if (!stripeUrl) throw new AppError(502, 'checkout_unavailable', 'Checkout is temporarily unavailable.');
    return stripeUrl;
  } catch (err) {
    deps.logger.warn('buy redirect failed', { slug: req.slug, err });
    const code = err instanceof AppError ? err.code : 'unavailable';
    return `${base}/checkout/unavailable?product=${encodeURIComponent(req.slug)}&reason=${encodeURIComponent(code)}`;
  }
}

/** The permanent, reusable Pay URL for a product (shown to admins and pasted into sales-page Buy buttons). */
export function payUrlFor(appBaseUrl: string, slug: string): string {
  return `${appBaseUrl.replace(/\/$/, '')}/pay/${slug}`;
}

export interface EmbeddedCheckout {
  clientSecret: string;
  publishableKey: string;
  product: { name: string; slug: string; imageUrl: string | null; priceCents: number; currency: string; description: string; format: string };
}

/** Embedded Checkout for the on-site checkout page: same server-side price, attribution and snapshot as /pay. */
export async function embeddedCheckout(deps: Deps, rawInput: unknown, ctx: CheckoutContext): Promise<EmbeddedCheckout> {
  const publishableKey = deps.config.stripePublishableKey;
  if (!publishableKey) throw new AppError(503, 'embedded_disabled', 'On-site checkout is not configured.');
  const result = await createCheckoutSession(deps, rawInput, ctx, { embedded: true });
  if (!result.clientSecret) throw new AppError(502, 'checkout_unavailable', 'Checkout is temporarily unavailable.');
  const product = (await deps.repo.getProductBySlug((rawInput as { slug: string }).slug))!;
  return {
    clientSecret: result.clientSecret,
    publishableKey,
    product: {
      name: product.name,
      slug: product.slug,
      imageUrl: product.image_url,
      priceCents: product.price_cents,
      currency: product.currency,
      description: product.short_description,
      format: product.format ?? 'guide',
    },
  };
}
