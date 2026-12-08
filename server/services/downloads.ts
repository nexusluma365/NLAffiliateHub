import { downloadRequestSchema } from '../../shared/schemas';
import { purchaseEmail } from '../clients/email';
import type { Deps } from '../deps';
import { nowOf } from '../deps';
import { AppError, badRequest, notFound, tooManyRequests } from '../errors';
import type { Entitlement, Order } from '../repo/types';
import { generateAccessToken, tokenMatches } from './tokens';
import { raiseAlert } from './notify';

export interface DownloadAccess {
  order: Order;
  entitlement: Entitlement;
}

/**
 * Authorizes access by EITHER the emailed access token OR a signed-in customer whose
 * account is linked to the order's customer record. Unknown/unauthorized both return 404
 * so order IDs cannot be probed.
 */
export async function authorizeDownload(deps: Deps, input: { orderId: string; token?: string; authUserId?: string | null }): Promise<DownloadAccess> {
  const order = await deps.repo.getOrder(input.orderId);
  const entitlement = order ? await deps.repo.getEntitlementByOrder(order.id) : null;
  if (!order || !entitlement) throw notFound('Download not found.');

  let allowed = false;
  if (input.token) allowed = tokenMatches(input.token, entitlement.access_token_hash);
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

/** Public, PII-free status for the checkout success page (keyed by the Stripe session id). */
export async function orderStatusForSession(deps: Deps, sessionId: string) {
  if (!/^cs_[A-Za-z0-9_]+$/.test(sessionId)) throw badRequest('Invalid session.');
  const order = await deps.repo.getOrderBySession(sessionId);
  if (!order) return { found: false as const };
  const product = await deps.repo.getProductById(order.product_id);
  return { found: true as const, paymentStatus: order.payment_status, fulfillmentStatus: order.fulfillment_status, productName: product?.name ?? null };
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
  const url = `${deps.config.appBaseUrl.replace(/\/$/, '')}/order/${order.id}/download?token=${token}`;
  await deps.mailer.send({ to: customer.email, ...purchaseEmail({ productName: product?.name ?? 'your purchase', downloadUrl: url, supportEmail: deps.config.supportEmail }) });
  return { sent: true };
}
