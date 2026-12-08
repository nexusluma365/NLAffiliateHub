import { describe, expect, it } from 'vitest';
import { estimateCommissionCents, parseMoneyToCents, parsePercentToBps } from '../shared/money';
import { productInputSchema } from '../shared/schemas';
import { checkUpload } from '../shared/uploadPolicy';
import { createCheckoutSession } from '../server/services/checkout';
import { listMarketplace } from '../server/services/marketplace';
import { publishProduct, validateForPublish } from '../server/services/publish';
import { registerUploadedAsset, requestUpload } from '../server/services/uploads';
import { addProduct, makeDeps } from './helpers';

const baseInput = {
  name: 'Focus Workbook',
  slug: 'focus-workbook',
  category_id: null,
  short_description: 'Short',
  transformation_description: 'From scattered to focused',
  full_description: 'Long',
  image_url: '',
  price_cents: 4900,
  currency: 'usd',
  commission_type: 'percentage' as const,
  commission_value: 4000,
  commission_display: '40%',
  featured: false,
  sales_page_url: '',
  checkout_configuration_id: '',
  marketing_headline: null,
  cta_text: null,
  target_audience: null,
  benefits: [],
  rewardful_campaign_id: '',
  promo_description: null,
  promo_image_url: '',
  affiliate_instructions: null,
  approved_claims: [],
  social_captions: [],
  email_templates: [],
  max_downloads: null,
  access_days: null,
  status: 'draft' as const,
};

describe('6. admin creates a product', () => {
  it('accepts a valid product form', () => {
    expect(productInputSchema.safeParse(baseInput).success).toBe(true);
  });
  it('rejects invalid slugs, >100% commissions, fixed commissions above price, and direct "published" status', () => {
    expect(productInputSchema.safeParse({ ...baseInput, slug: 'Bad Slug' }).success).toBe(false);
    expect(productInputSchema.safeParse({ ...baseInput, commission_value: 10001 }).success).toBe(false);
    expect(productInputSchema.safeParse({ ...baseInput, commission_type: 'fixed', commission_value: 5000 }).success).toBe(false);
    expect(productInputSchema.safeParse({ ...baseInput, status: 'published' }).success).toBe(false);
    expect(productInputSchema.safeParse({ ...baseInput, checkout_configuration_id: 'prod_123' }).success).toBe(false);
  });
  it('uses integer minor units for money', () => {
    expect(parseMoneyToCents('49.99')).toBe(4999);
    expect(parseMoneyToCents('0.1')).toBe(10);
    expect(parseMoneyToCents('1e3')).toBeNull();
    expect(parsePercentToBps('12.5')).toBe(1250);
    expect(parsePercentToBps('101')).toBeNull();
    expect(estimateCommissionCents(4999, 'percentage', 3333)).toBe(1666); // floor, no float drift
    expect(estimateCommissionCents(4900, 'fixed', 1500)).toBe(1500);
  });
});

describe('7. publication validation', () => {
  async function readyProduct() {
    const ctx = makeDeps();
    const product = addProduct(ctx.repo, { status: 'ready_for_review' });
    ctx.repo.licenses.set(product.id, {
      product_id: product.id,
      supplier_name: 'Owner LLC',
      license_type: 'Commercial resale',
      permitted_uses: 'Sell to end customers',
      license_document_key: 'products/x/license_document/doc.pdf',
      verification_status: 'verified',
    });
    const asset = await ctx.repo.insertAsset({ product_id: product.id, asset_type: 'deliverable', storage_key: `products/${product.id}/deliverable/a.zip`, file_name: 'a.zip', mime_type: 'application/zip', file_size: 1000, verified: true });
    ctx.storage.objects.set(`private:${asset.storage_key}`, { size: 1000, contentType: 'application/zip' });
    return { ...ctx, product };
  }

  it('publishes when every check passes', async () => {
    const { deps, repo, product } = await readyProduct();
    const res = await publishProduct(deps, 'admin-user', product.id);
    expect(res.published).toBe(true);
    expect(repo.products.get(product.id)!.status).toBe('published');
    expect(repo.auditLog.some((l) => l.action === 'product.published')).toBe(true);
  });

  it('blocks publication without a verified license', async () => {
    const { deps, repo, product } = await readyProduct();
    repo.licenses.get(product.id)!.verification_status = 'pending';
    const res = await publishProduct(deps, 'admin-user', product.id);
    expect(res.published).toBe(false);
    expect(res.checks.find((c) => c.key === 'license')!.ok).toBe(false);
    expect(repo.products.get(product.id)!.status).toBe('ready_for_review');
  });

  it('blocks publication when the deliverable is missing from storage', async () => {
    const { deps, storage, product } = await readyProduct();
    storage.objects.clear();
    const { checks } = await validateForPublish(deps, product.id);
    expect(checks.find((c) => c.key === 'deliverables')!.ok).toBe(false);
  });

  it('blocks publication when the Rewardful campaign pays a different commission', async () => {
    const { deps, repo, product } = await readyProduct();
    repo.products.get(product.id)!.commission_value = 5000; // campaign pays 40%
    const { checks } = await validateForPublish(deps, product.id);
    expect(checks.find((c) => c.key === 'tracking')!.ok).toBe(false);
  });

  it('blocks publication when the configured Stripe price disagrees with the product price', async () => {
    const { deps, repo, stripe, product } = await readyProduct();
    repo.products.get(product.id)!.checkout_configuration_id = 'price_abc';
    stripe.prices.set('price_abc', { id: 'price_abc', unit_amount: 2900, currency: 'usd', active: true, type: 'one_time' });
    const { checks } = await validateForPublish(deps, product.id);
    expect(checks.find((c) => c.key === 'checkout')!.ok).toBe(false);
  });

  it('blocks publication of required-field gaps', async () => {
    const { deps, repo, product } = await readyProduct();
    repo.products.get(product.id)!.image_url = null;
    const { checks } = await validateForPublish(deps, product.id);
    expect(checks.find((c) => c.key === 'required_fields')!.message).toContain('image_url');
  });
});

describe('8 & 9. marketplace visibility', () => {
  it('lists published products with estimated commission and hides drafts/archived', async () => {
    const { deps, repo } = makeDeps();
    const live = addProduct(repo, { name: 'Live One', price_cents: 10000, commission_value: 3000 });
    addProduct(repo, { name: 'Draft One', status: 'draft' });
    addProduct(repo, { name: 'Archived One', status: 'archived' });
    addProduct(repo, { name: 'Review One', status: 'ready_for_review' });
    const res = await listMarketplace(deps, {});
    expect(res.items.map((i) => i.id)).toEqual([live.id]);
    expect(res.items[0].estimated_commission_cents).toBe(3000);
  });

  it('supports search, price, commission and featured filters with pagination', async () => {
    const { deps, repo } = makeDeps();
    for (let i = 0; i < 30; i++) addProduct(repo, { name: `Item ${i}`, price_cents: 1000 + i * 100, featured: i % 10 === 0 });
    expect((await listMarketplace(deps, { pageSize: '24' })).items).toHaveLength(24);
    expect((await listMarketplace(deps, { page: '2', pageSize: '24' })).items).toHaveLength(6);
    expect((await listMarketplace(deps, { featured: '1' })).total).toBe(3);
    expect((await listMarketplace(deps, { minPrice: '3500' })).total).toBe(5);
    expect((await listMarketplace(deps, { minCommission: '5000' })).total).toBe(0);
    expect((await listMarketplace(deps, { q: 'Item 2' })).total).toBeGreaterThan(0);
  });
});

describe('10. checkout uses server-validated pricing', () => {
  it('ignores any client-supplied amount and charges the product price', async () => {
    const { deps, repo, stripe } = makeDeps();
    const p = addProduct(repo, { price_cents: 4900 });
    await createCheckoutSession(deps, { slug: p.slug, price_cents: 1, amount: 1, unit_amount: 1 }, 'client');
    const params = stripe.sessions[0];
    expect(params.line_items![0].price_data!.unit_amount).toBe(4900);
    expect(params.metadata!.product_id).toBe(p.id);
    expect(params.mode).toBe('payment');
    expect(params.customer_creation).toBe('always');
  });

  it('passes the Rewardful referral as client_reference_id only when it is a valid UUID', async () => {
    const { deps, repo, stripe } = makeDeps();
    const p = addProduct(repo);
    await createCheckoutSession(deps, { slug: p.slug, referral: '7f0a9b3c-1d2e-4f50-8a6b-9c0d1e2f3a4b' }, 'c');
    await createCheckoutSession(deps, { slug: p.slug, referral: '' }, 'c');
    await createCheckoutSession(deps, { slug: p.slug, referral: 'x"; drop' }, 'c');
    await createCheckoutSession(deps, { slug: p.slug }, 'c');
    expect(stripe.sessions[0].client_reference_id).toBe('7f0a9b3c-1d2e-4f50-8a6b-9c0d1e2f3a4b');
    expect(stripe.sessions.slice(1).every((session) => !('client_reference_id' in session))).toBe(true);
  });

  it('refuses drafts, samples, and Stripe prices that disagree with the product', async () => {
    const { deps, repo, stripe } = makeDeps();
    const draft = addProduct(repo, { status: 'draft' });
    const sample = addProduct(repo, { is_sample: true });
    const mismatched = addProduct(repo, { checkout_configuration_id: 'price_x' });
    stripe.prices.set('price_x', { id: 'price_x', unit_amount: 100, currency: 'usd', active: true, type: 'one_time' });
    await expect(createCheckoutSession(deps, { slug: draft.slug }, 'c')).rejects.toMatchObject({ status: 404 });
    await expect(createCheckoutSession(deps, { slug: sample.slug }, 'c')).rejects.toMatchObject({ status: 409 });
    await expect(createCheckoutSession(deps, { slug: mismatched.slug }, 'c')).rejects.toMatchObject({ code: 'price_mismatch' });
  });

  it('uses a matching Stripe Price ID when configured', async () => {
    const { deps, repo, stripe } = makeDeps();
    const p = addProduct(repo, { checkout_configuration_id: 'price_ok' });
    stripe.prices.set('price_ok', { id: 'price_ok', unit_amount: 4900, currency: 'usd', active: true, type: 'one_time' });
    await createCheckoutSession(deps, { slug: p.slug }, 'c');
    expect(stripe.sessions[0].line_items![0]).toEqual({ price: 'price_ok', quantity: 1 });
  });

  it('rate limits checkout creation', async () => {
    const { deps, repo } = makeDeps();
    const p = addProduct(repo);
    for (let i = 0; i < 20; i++) await createCheckoutSession(deps, { slug: p.slug }, 'flood');
    await expect(createCheckoutSession(deps, { slug: p.slug }, 'flood')).rejects.toMatchObject({ status: 429 });
  });
});

describe('safe uploads', () => {
  it('enforces type and size policy', () => {
    expect(checkUpload('deliverable', 'course.zip', 'application/zip', 10_000).ok).toBe(true);
    expect(checkUpload('deliverable', 'evil.exe', 'application/octet-stream', 10).ok).toBe(false);
    expect(checkUpload('product_image', 'a.png', 'image/png', 50 * 1024 * 1024).ok).toBe(false);
    expect(checkUpload('deliverable', 'a.pdf', 'application/zip', 10).ok).toBe(false);
  });

  it('issues a presigned upload and verifies the stored object before recording it', async () => {
    const { deps, repo, storage } = makeDeps();
    const p = addProduct(repo, { status: 'draft' });
    const { storageKey, uploadUrl } = await requestUpload(deps, 'admin', { productId: p.id, assetType: 'deliverable', fileName: 'My Course.zip', mimeType: 'application/zip', fileSize: 2048 });
    expect(uploadUrl).toContain('private');
    expect(storageKey.startsWith(`products/${p.id}/deliverable/`)).toBe(true);
    await expect(registerUploadedAsset(deps, 'admin', { productId: p.id, assetType: 'deliverable', storageKey, fileName: 'My Course.zip' })).rejects.toThrow(/not found/);
    storage.objects.set(`private:${storageKey}`, { size: 2048, contentType: 'application/zip' });
    const { asset, publicUrl } = await registerUploadedAsset(deps, 'admin', { productId: p.id, assetType: 'deliverable', storageKey, fileName: 'My Course.zip' });
    expect(asset.verified).toBe(true);
    expect(publicUrl).toBeNull(); // deliverables never get public URLs
    await expect(registerUploadedAsset(deps, 'admin', { productId: p.id, assetType: 'deliverable', storageKey: `products/other/deliverable/x.zip`, fileName: 'x.zip' })).rejects.toThrow();
  });
});
