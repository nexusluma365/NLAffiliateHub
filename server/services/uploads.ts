import { randomUUID } from 'node:crypto';
import { registerAssetSchema, registerExistingAssetSchema, uploadRequestSchema } from '../../shared/schemas';
import { checkUpload, isSafeStorageKey, mimeForExtension, sanitizeFileName, UPLOAD_POLICIES } from '../../shared/uploadPolicy';
import type { Deps } from '../deps';
import { badRequest, notFound } from '../errors';

/** Step 1: validate declared file and hand back a short-lived presigned PUT URL. */
export async function requestUpload(deps: Deps, actorUserId: string, raw: unknown) {
  const parsed = uploadRequestSchema.safeParse(raw);
  if (!parsed.success) throw badRequest('Invalid upload request.');
  const { productId, assetType, fileName, mimeType, fileSize } = parsed.data;
  if (!(await deps.repo.getProductById(productId))) throw notFound('Product not found.');
  const check = checkUpload(assetType, fileName, mimeType, fileSize);
  if (!check.ok) throw badRequest(check.reason);

  const policy = UPLOAD_POLICIES[assetType];
  const storageKey = `products/${productId}/${assetType}/${randomUUID()}-${sanitizeFileName(fileName)}`;
  const uploadUrl = await deps.storage.presignPut(policy.visibility, storageKey, mimeType, fileSize, 900);
  await deps.repo.audit(actorUserId, 'asset.upload_requested', 'product_assets', null, { productId, assetType, storageKey });
  return { uploadUrl, storageKey, headers: { 'Content-Type': mimeType } };
}

/** Step 2: after the browser PUTs the file, confirm it in R2 and record its metadata. */
export async function registerUploadedAsset(deps: Deps, actorUserId: string, raw: unknown) {
  const parsed = registerAssetSchema.safeParse(raw);
  if (!parsed.success) throw badRequest('Invalid asset registration.');
  const { productId, assetType, storageKey, fileName } = parsed.data;
  if (!storageKey.startsWith(`products/${productId}/${assetType}/`) || storageKey.includes('..')) throw badRequest('Storage key does not belong to this product.');

  const policy = UPLOAD_POLICIES[assetType];
  const head = await deps.storage.head(policy.visibility, storageKey);
  if (!head) throw badRequest('Upload not found in storage. Please upload again.');
  const check = checkUpload(assetType, fileName, head.contentType ?? '', head.size);
  if (!check.ok) throw badRequest(`Stored file rejected: ${check.reason}`);

  const asset = await deps.repo.insertAsset({
    product_id: productId,
    asset_type: assetType,
    storage_key: storageKey,
    file_name: sanitizeFileName(fileName),
    mime_type: head.contentType!,
    file_size: head.size,
    verified: true,
  });
  await deps.repo.audit(actorUserId, 'asset.registered', 'product_assets', asset.id, { productId, assetType, size: head.size });
  return { asset, publicUrl: policy.visibility === 'public' ? deps.storage.publicUrl(storageKey) : null };
}

/**
 * Register a file that already exists in R2 (e.g. uploaded earlier through the Cloudflare dashboard).
 * The object must be in the bucket the asset type requires: paid deliverables and license documents
 * only from the PRIVATE bucket. The server HEADs the object and applies the same type/size policy.
 */
export async function registerExistingAsset(deps: Deps, actorUserId: string, raw: unknown) {
  const parsed = registerExistingAssetSchema.safeParse(raw);
  if (!parsed.success) throw badRequest('Invalid registration request.');
  const { productId, assetType, storageKey } = parsed.data;
  if (!isSafeStorageKey(storageKey)) throw badRequest('That object key is not allowed.');
  if (!(await deps.repo.getProductById(productId))) throw notFound('Product not found.');

  const policy = UPLOAD_POLICIES[assetType];
  const head = await deps.storage.head(policy.visibility, storageKey);
  if (!head) {
    throw badRequest(
      `No object "${storageKey}" was found in the ${policy.visibility} bucket.` +
        (policy.visibility === 'private' ? ' Paid files must live in the private bucket — see docs/R2_MIGRATION.md if yours are in a public bucket.' : ''),
    );
  }
  const fileName = sanitizeFileName(parsed.data.fileName ?? storageKey.split('/').pop() ?? 'file');
  // Objects uploaded via the Cloudflare dashboard often carry no useful type; infer it from the extension.
  const stored = head.contentType && head.contentType !== 'application/octet-stream' ? head.contentType : null;
  const contentType = stored ?? mimeForExtension(fileName) ?? '';
  const check = checkUpload(assetType, fileName, contentType, head.size);
  if (!check.ok) throw badRequest(`Stored file rejected: ${check.reason}`);
  if ((await deps.repo.listAssets(productId)).some((a) => a.storage_key === storageKey)) throw badRequest('This file is already registered for the product.');

  const asset = await deps.repo.insertAsset({
    product_id: productId, asset_type: assetType, storage_key: storageKey, file_name: fileName,
    mime_type: contentType, file_size: head.size, verified: true,
  });
  await deps.repo.audit(actorUserId, 'asset.registered_existing', 'product_assets', asset.id, { productId, assetType, size: head.size, storageKey });
  return { asset, publicUrl: policy.visibility === 'public' ? deps.storage.publicUrl(storageKey) : null };
}
