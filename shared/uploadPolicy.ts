import type { AssetType } from './schemas';

const MB = 1024 * 1024;

interface Policy {
  maxBytes: number;
  mimeTypes: string[];
  extensions: string[];
  /** public bucket (served from R2 public domain) vs private bucket */
  visibility: 'public' | 'private';
}

const IMAGES = { mimeTypes: ['image/png', 'image/jpeg', 'image/webp'], extensions: ['png', 'jpg', 'jpeg', 'webp'] };

export const UPLOAD_POLICIES: Record<AssetType, Policy> = {
  deliverable: {
    maxBytes: 2048 * MB,
    mimeTypes: [
      'application/zip',
      'application/x-zip-compressed',
      'application/pdf',
      'application/epub+zip',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      'audio/mpeg',
      'video/mp4',
    ],
    extensions: ['zip', 'pdf', 'epub', 'docx', 'xlsx', 'pptx', 'mp3', 'mp4'],
    visibility: 'private',
  },
  license_document: {
    maxBytes: 25 * MB,
    mimeTypes: ['application/pdf', 'image/png', 'image/jpeg'],
    extensions: ['pdf', 'png', 'jpg', 'jpeg'],
    visibility: 'private',
  },
  product_image: { ...IMAGES, maxBytes: 8 * MB, visibility: 'public' },
  promo_image: { ...IMAGES, maxBytes: 8 * MB, visibility: 'public' },
  marketing_resource: {
    maxBytes: 100 * MB,
    mimeTypes: [...IMAGES.mimeTypes, 'application/pdf', 'application/zip', 'video/mp4'],
    extensions: [...IMAGES.extensions, 'pdf', 'zip', 'mp4'],
    visibility: 'public',
  },
};

// The declared content type must agree with the extension.
const EXT_MIME: Record<string, string[]> = {
  zip: ['application/zip', 'application/x-zip-compressed'],
  pdf: ['application/pdf'],
  epub: ['application/epub+zip'],
  docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  xlsx: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  pptx: ['application/vnd.openxmlformats-officedocument.presentationml.presentation'],
  mp3: ['audio/mpeg'],
  mp4: ['video/mp4'],
  png: ['image/png'],
  jpg: ['image/jpeg'],
  jpeg: ['image/jpeg'],
  webp: ['image/webp'],
};

export type UploadCheck = { ok: true } | { ok: false; reason: string };

export function checkUpload(assetType: AssetType, fileName: string, mimeType: string, size: number): UploadCheck {
  const policy = UPLOAD_POLICIES[assetType];
  const ext = fileName.includes('.') ? fileName.split('.').pop()!.toLowerCase() : '';
  if (!policy.extensions.includes(ext)) return { ok: false, reason: `File extension .${ext || '?'} is not allowed for ${assetType}` };
  if (!policy.mimeTypes.includes(mimeType)) return { ok: false, reason: `Content type ${mimeType} is not allowed for ${assetType}` };
  if (!EXT_MIME[ext]?.includes(mimeType)) return { ok: false, reason: `Content type ${mimeType} does not match .${ext}` };
  if (!Number.isInteger(size) || size <= 0) return { ok: false, reason: 'Empty file' };
  if (size > policy.maxBytes) return { ok: false, reason: `File exceeds ${Math.round(policy.maxBytes / MB)} MB limit` };
  return { ok: true };
}

/** Content type implied by a file extension (used when an existing R2 object has no useful type). */
export function mimeForExtension(fileName: string): string | null {
  const ext = fileName.includes('.') ? fileName.split('.').pop()!.toLowerCase() : '';
  return EXT_MIME[ext]?.[0] ?? null;
}

/** Object keys an admin may register: no traversal, no leading slash, printable characters only. */
export function isSafeStorageKey(key: string): boolean {
  return key.length >= 3 && key.length <= 400 && !key.startsWith('/') && !key.split('/').includes('..') && /^[A-Za-z0-9!_.*'()\/ -]+$/.test(key);
}

export function sanitizeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? 'file';
  return base.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/-+/g, '-').slice(0, 120) || 'file';
}
