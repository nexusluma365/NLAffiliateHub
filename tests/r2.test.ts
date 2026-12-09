import { describe, expect, it } from 'vitest';
import { R2Storage } from '../server/clients/r2';

const storage = new R2Storage({
  accountId: 'acct', accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'secret',
  privateBucket: 'private-bucket', publicBucket: 'public-bucket', publicBaseUrl: 'https://assets.example.com',
});

describe('R2 presigned uploads', () => {
  it('do not carry an SDK checksum, so browser uploads of real files are accepted', async () => {
    const url = new URL(await storage.presignPut('public', 'products/p/cover.png', 'image/png', 123_456));
    const checksumParams = [...url.searchParams.keys()].filter((k) => /checksum/i.test(k));
    expect(checksumParams).toEqual([]);
  });

  it('target the right bucket and sign the exact file size', async () => {
    const url = new URL(await storage.presignPut('private', 'products/p/file.zip', 'application/zip', 42));
    expect(url.hostname).toBe('private-bucket.acct.r2.cloudflarestorage.com');
    expect(url.pathname).toBe('/products/p/file.zip');
    expect(url.searchParams.get('X-Amz-SignedHeaders')).toContain('content-length');
  });
});
