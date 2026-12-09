// Cloudflare R2 via its S3-compatible API (endpoint https://<account_id>.r2.cloudflarestorage.com, region "auto").
// Paid deliverables live in a PRIVATE bucket and are only ever served through short-lived presigned GET URLs.
import { GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { ProviderError } from '../errors';

export type BucketKind = 'private' | 'public';

export interface ObjectStorage {
  presignPut(bucket: BucketKind, key: string, contentType: string, contentLength: number, ttlSeconds?: number): Promise<string>;
  presignGet(key: string, downloadFileName: string, ttlSeconds: number): Promise<string>;
  head(bucket: BucketKind, key: string): Promise<{ size: number; contentType: string | null } | null>;
  publicUrl(key: string): string;
}

export interface R2Config {
  accountId: string;
  endpoint?: string;
  accessKeyId: string;
  secretAccessKey: string;
  privateBucket: string;
  publicBucket: string;
  publicBaseUrl: string;
}

export class R2Storage implements ObjectStorage {
  private s3: S3Client;

  constructor(private cfg: R2Config) {
    this.s3 = new S3Client({
      region: 'auto',
      endpoint: cfg.endpoint ?? `https://${cfg.accountId}.r2.cloudflarestorage.com`,
      credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
      // Cloudflare's recommended setting for R2. Without it, AWS SDK >= 3.729 signs every presigned
      // PUT with the CRC32 of an EMPTY body (x-amz-checksum-crc32=AAAAAA==), so real browser uploads
      // can be rejected as a checksum mismatch.
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    });
  }

  private bucket(kind: BucketKind) {
    return kind === 'private' ? this.cfg.privateBucket : this.cfg.publicBucket;
  }

  presignPut(kind: BucketKind, key: string, contentType: string, contentLength: number, ttlSeconds = 900) {
    // ContentLength is signed, so the browser must upload exactly the declared number of bytes. The type is
    // re-checked after upload (HEAD in uploads/complete), and the allowed extensions are enforced server-side.
    return getSignedUrl(
      this.s3,
      new PutObjectCommand({ Bucket: this.bucket(kind), Key: key, ContentType: contentType, ContentLength: contentLength }),
      { expiresIn: ttlSeconds },
    );
  }

  presignGet(key: string, downloadFileName: string, ttlSeconds: number) {
    const safe = downloadFileName.replace(/["\\\r\n]/g, '');
    return getSignedUrl(
      this.s3,
      new GetObjectCommand({
        Bucket: this.cfg.privateBucket,
        Key: key,
        ResponseContentDisposition: `attachment; filename="${safe}"`,
      }),
      { expiresIn: ttlSeconds },
    );
  }

  async head(kind: BucketKind, key: string) {
    try {
      const res = await this.s3.send(new HeadObjectCommand({ Bucket: this.bucket(kind), Key: key }));
      return { size: Number(res.ContentLength ?? 0), contentType: res.ContentType ?? null };
    } catch (err) {
      const status = (err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
      if (status === 404) return null;
      throw new ProviderError('r2', status ?? null, (err as Error).message, true);
    }
  }

  publicUrl(key: string) {
    return `${this.cfg.publicBaseUrl.replace(/\/$/, '')}/${key.split('/').map(encodeURIComponent).join('/')}`;
  }
}
