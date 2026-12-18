import { downloadRequestSchema, recoverDownloadsSchema } from '../../shared/schemas';
import { escapeHtml, purchaseEmail } from '../clients/email';
import type { Deps } from '../deps';
import { baseUrl, nowOf } from '../deps';
import { AppError, badRequest, notFound, tooManyRequests } from '../errors';
import type { Entitlement, Order } from '../repo/types';
import { orderForAccessToken } from './delivery';
import { generateAccessToken, tokenMatches } from './tokens';
import { raiseAlert } from './notify';

export interface DownloadAccess {
  order: Order;
  entitlement: Entitlement;
}

/** How long the Stripe session id on the thank-you page can open the download directly. */
export const SESSION_ACCESS_WINDOW_MS = 24 * 3600_000;

/**
 * Authorizes access by ONE of:
 *  - the emailed access token (256-bit, stored only as a hash);
 *  - the Stripe Checkout Session id of this order, for 24 hours after purchase (the thank-you page);
 *  - a signed-in customer account linked to the order's customer record.
 * Never by order id alone. Unknown and unauthorized both return 404 so order ids cannot be probed.
 */
export async function authorizeDownload(deps: Deps, input: { orderId?: string; token?: string; sessionId?: string; accessToken?: string; authUserId?: string | null }): Promise<DownloadAccess> {
  // A post-payment access token identifies its order by itself.
  const viaAccess = input.accessToken ? await orderForAccessToken(deps, input.accessToken) : null;
  if (input.accessToken && !viaAccess) throw notFound('This download link has expired. Use the link in your purchase email, or request a new one.');
  if (viaAccess && input.orderId && input.orderId !== viaAccess.id) throw notFound('Download not found.');
  const order = viaAccess ?? (input.orderId ? await deps.repo.getOrder(input.orderId) : null);
  const entitlement = order ? await deps.repo.getEntitlementByOrder(order.id) : null;
  if (!order || !entitlement) throw notFound('Download not found.');

  let allowed = Boolean(viaAccess);
  if (!allowed && input.token) allowed = tokenMatches(input.token, entitlement.access_token_hash);
  if (!allowed && input.sessionId && input.sessionId === order.stripe_checkout_session_id) {
    const paidAt = Date.parse(order.paid_at ?? order.created_at ?? '');
    allowed = Number.isFinite(paidAt) && nowOf(deps).getTime() - paidAt < SESSION_ACCESS_WINDOW_MS;
  }
  if (!allowed && input.authUserId && order.customer_id) {
    const customer = await deps.repo.getCustomer(order.customer_id);
    allowed = Boolean(customer?.auth_user_id && customer.auth_user_id === input.authUserId);
  }
  if (!allowed) throw notFound('Download not found.');

  if (entitlement.status === 'revoked') {
    throw new AppError(410, 'revoked', entitlement.revoke_reason === 'refunded' ? 'Access ended because this order was refunded.' : 'Access to this purchase has been revoked.');
  }
  if (entitlement.status === 'suspended') throw new AppError(403, 'suspended', 'Access is paused while a payment dispute is reviewed.');
  if (entitlement.expires_at && new Date(entitlement.expires_at) <= nowOf(deps)) throw new AppError(410, 'expired', 'Your access period for this purchase has ended.');
  if (order.payment_status !== 'paid' && order.payment_status !== 'partially_refunded') throw new AppError(403, 'unpaid', 'Payment for this order is not complete.');
  return { order, entitlement };
}

export async function describeDownloads(deps: Deps, raw: unknown, authUserId: string | null) {
  const parsed = downloadRequestSchema.safeParse(raw);
  if (!parsed.success) throw badRequest('Invalid request.');
  const { order, entitlement } = await authorizeDownload(deps, { ...parsed.data, authUserId });
  const product = await deps.repo.getProductById(order.product_id);
  const files = (await deps.repo.listAssets(order.product_id, 'deliverable')).map((a) => ({ id: a.id, fileName: a.file_name, size: a.file_size }));
  return {
    productName: product?.name ?? 'Your purchase',
    productImageUrl: product?.image_url ?? null,
    files,
    downloadsUsed: entitlement.download_count,
    maxDownloads: entitlement.max_downloads,
    expiresAt: entitlement.expires_at,
  };
}

/** Issues a short-lived presigned URL for one deliverable after re-checking the entitlement. */
export async function createDownloadUrl(deps: Deps, raw: unknown, authUserId: string | null, clientKey: string) {
  const parsed = downloadRequestSchema.safeParse(raw);
  if (!parsed.success || !parsed.data.assetId) throw badRequest('Invalid request.');
  if (!(await deps.repo.rateLimit(`download:${clientKey}`, 30, 600))) throw tooManyRequests();
  const { order, entitlement } = await authorizeDownload(deps, { ...parsed.data, authUserId });

  const asset = await deps.repo.getAsset(parsed.data.assetId);
  if (!asset || asset.product_id !== order.product_id || asset.asset_type !== 'deliverable') throw notFound('File not found.');
  if (!(await deps.repo.consumeDownload(entitlement.id, asset.id))) {
    throw new AppError(429, 'download_limit', 'The download limit for this purchase has been reached. Contact support for help.');
  }
  const ttl = deps.config.downloadUrlTtlSeconds;
  let url: string;
  try {
    url = await deps.storage.presignGet(asset.storage_key, asset.file_name, ttl);
  } catch (err) {
    await raiseAlert(deps, {
      dedupe_key: `download:${asset.id}`,
      severity: 'critical',
      category: 'fulfillment',
      title: 'Customer download failed',
      message: `Could not create a download link for "${asset.file_name}": ${(err as Error).message}`,
      recommended_action: 'Check the R2 credentials and that the object still exists in the private bucket (Admin → Products → files).',
      product_id: asset.product_id,
      order_id: order.id,
    });
    throw err;
  }
  return { url, expiresInSeconds: ttl };
}

/**
 * Status for the checkout success page, keyed by the Stripe session id (only the buyer has it).
 * Returns the order id so the page can open the download directly for 24 hours; no customer PII.
 */
export async function orderStatusForSession(deps: Deps, sessionId: string) {
  if (!/^cs_[A-Za-z0-9_]+$/.test(sessionId)) throw badRequest('Invalid session.');
  const order = await deps.repo.getOrderBySession(sessionId);
  if (!order) {
    const checkout = await deps.repo.getCheckoutBySession(sessionId);
    return { found: false as const, known: Boolean(checkout) };
  }
  const product = await deps.repo.getProductById(order.product_id);
  const paidAt = Date.parse(order.paid_at ?? order.created_at ?? '');
  const directAccess = order.fulfillment_status === 'fulfilled' && Number.isFinite(paidAt) && nowOf(deps).getTime() - paidAt < SESSION_ACCESS_WINDOW_MS;
  return {
    found: true as const,
    paymentStatus: order.payment_status,
    fulfillmentStatus: order.fulfillment_status,
    productName: product?.name ?? null,
    orderId: directAccess ? order.id : null,
  };
}

/** Rotates the access token and emails a fresh link to the purchase email (never to the caller). */
export async function resendDownloadEmail(deps: Deps, sessionId: string, clientKey: string) {
  if (!/^cs_[A-Za-z0-9_]+$/.test(sessionId)) throw badRequest('Invalid session.');
  if (!(await deps.repo.rateLimit(`resend:${sessionId}`, 3, 3600)) || !(await deps.repo.rateLimit(`resend-ip:${clientKey}`, 10, 3600))) throw tooManyRequests();
  const order = await deps.repo.getOrderBySession(sessionId);
  const ent = order ? await deps.repo.getEntitlementByOrder(order.id) : null;
  const customer = order?.customer_id ? await deps.repo.getCustomer(order.customer_id) : null;
  if (!order || !ent || ent.status !== 'active' || !customer) return { sent: false };
  const product = await deps.repo.getProductById(order.product_id);
  const { token, hash } = generateAccessToken();
  await deps.repo.updateEntitlement(ent.id, { access_token_hash: hash });
  const url = `${baseUrl(deps)}/order/${order.id}/download?token=${token}`;
  await deps.mailer.send({ to: customer.email, ...purchaseEmail({ productName: product?.name ?? 'your purchase', downloadUrl: url, supportEmail: deps.config.supportEmail }) });
  return { sent: true };
}

/**
 * Lost-link recovery: emails fresh download links for every active purchase made with this email.
 * The response never reveals whether the email has purchases (no enumeration); links go only to the
 * purchase email address, and older links stop working when tokens rotate.
 */
export async function recoverDownloadsByEmail(deps: Deps, raw: unknown, clientKey: string) {
  const parsed = recoverDownloadsSchema.safeParse(raw);
  if (!parsed.success) throw badRequest(parsed.error.issues[0]?.message ?? 'Enter a valid email.');
  const email = parsed.data.email;
  if (!(await deps.repo.rateLimit(`recover:${email}`, 3, 3600)) || !(await deps.repo.rateLimit(`recover-ip:${clientKey}`, 10, 3600))) throw tooManyRequests();
  const customer = await deps.repo.getCustomerByEmail(email);
  if (!customer) return { ok: true };
  const links: { name: string; url: string }[] = [];
  for (const order of await deps.repo.listOrdersByCustomer(customer.id)) {
    const ent = await deps.repo.getEntitlementByOrder(order.id);
    if (!ent || ent.status !== 'active' || (ent.expires_at && Date.parse(ent.expires_at) <= nowOf(deps).getTime())) continue;
    const product = await deps.repo.getProductById(order.product_id);
    const { token, hash } = generateAccessToken();
    await deps.repo.updateEntitlement(ent.id, { access_token_hash: hash });
    links.push({ name: product?.name ?? 'Your purchase', url: `${baseUrl(deps)}/order/${order.id}/download?token=${token}` });
  }
  if (!links.length) return { ok: true };
  const list = links.map((l) => `${l.name}: ${l.url}`);
  try {
    await deps.mailer.send({
      to: customer.email,
      subject: 'Your Nexus Luma download links',
      text: `Here are fresh links to your purchases:\n\n${list.join('\n\n')}\n\nKeep these links private. Questions? ${deps.config.supportEmail}`,
      html: `<p>Here are fresh links to your purchases:</p><ul>${links.map((l) => `<li><a href="${escapeHtml(l.url)}">${escapeHtml(l.name)}</a></li>`).join('')}</ul><p>Keep these links private. Questions? ${escapeHtml(deps.config.supportEmail)}</p>`,
    });
  } catch (err) {
    deps.logger.error('recovery email failed', { err });
    await raiseAlert(deps, {
      dedupe_key: 'email:customer:recovery', severity: 'warning', category: 'email', title: 'Download recovery email failed',
      message: `A customer requested their download links but the email could not be sent: ${(err as Error).message}`,
      recommended_action: 'Check the Resend API key and domain verification.',
    });
  }
  return { ok: true };
}
