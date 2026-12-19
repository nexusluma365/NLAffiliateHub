import { describe, expect, it } from 'vitest';
import { estimateCommissionCents, parseMoneyToCents, parsePercentToBps } from '../shared/money';
import { productInputSchema } from '../shared/schemas';
import { checkUpload } from '../shared/uploadPolicy';
import { createCheckoutSession } from '../server/services/checkout';
import { listMarketplace } from '../server/services/marketplace';
import { publishProduct, removeProduct, validateForPublish } from '../server/services/publish';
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

  it('records the product as owned by Nexus Luma when no verified license is on file', async () => {
    const { deps, repo, product } = await readyProduct();
    repo.licenses.delete(product.id);
    const { checks } = await validateForPublish(deps, product.id);
    expect(checks.find((c) => c.key === 'license')).toBeUndefined();
    expect(checks.every((c) => c.ok)).toBe(true);
    const res = await publishProduct(deps, 'admin-user', product.id);
    expect(res.published).toBe(true);
    expect(repo.licenses.get(product.id)).toMatchObject({ license_type: 'owned', verification_status: 'verified' });
    expect(repo.auditLog.some((l) => l.action === 'product.license_marked_owned')).toBe(true);
  });

  it('approves an https sales page domain on publish, but rejects http pages', async () => {
    const { deps, repo, product } = await readyProduct();
    repo.products.get(product.id)!.sales_page_url = 'http://mysite.example/p';
    const bad = (await validateForPublish(deps, product.id)).checks.find((c) => c.key === 'required_fields')!;
    expect(bad.ok).toBe(false);
    expect(bad.message).toContain('https://');
    repo.products.get(product.id)!.sales_page_url = 'https://mysite.example/p';
    const v = await validateForPublish(deps, product.id);
    expect(v.ok).toBe(true);
    expect(v.checks.find((c) => c.key === 'tracking')).toBeUndefined();
    expect(v.fixes.approveDomains).toEqual(['mysite.example']);
    expect(repo.approvedDomains).not.toContain('mysite.example');
    expect((await publishProduct(deps, 'admin-user', product.id)).published).toBe(true);
    expect(repo.approvedDomains).toContain('mysite.example');
  });

  it('publishes without the optional transformation statement and long description', async () => {
    const { deps, repo, product } = await readyProduct();
    Object.assign(repo.products.get(product.id)!, { transformation_description: '', full_description: '' });
    expect((await publishProduct(deps, 'admin-user', product.id)).published).toBe(true);
  });

  it('blocks publication when the deliverable is missing from storage', async () => {
    const { deps, storage, product } = await readyProduct();
    storage.objects.clear();
    const { checks } = await validateForPublish(deps, product.id);
    expect(checks.find((c) => c.key === 'deliverables')!.ok).toBe(false);
  });

  it('blocks publication with a zero or price-sized commission, or a non-https sales page', async () => {
    const { deps, repo, product } = await readyProduct();
    repo.products.get(product.id)!.commission_type = 'fixed';
    repo.products.get(product.id)!.commission_value = 4900;
    expect((await validateForPublish(deps, product.id)).checks.find((c) => c.key === 'required_fields')!.ok).toBe(false);
    repo.products.get(product.id)!.commission_value = 0;
    expect((await validateForPublish(deps, product.id)).checks.find((c) => c.key === 'required_fields')!.ok).toBe(false);
    Object.assign(repo.products.get(product.id)!, { commission_type: 'percentage', commission_value: 5000, sales_page_url: 'http://other.example/p' });
    expect((await validateForPublish(deps, product.id)).checks.find((c) => c.key === 'required_fields')!.ok).toBe(false);
    repo.products.get(product.id)!.sales_page_url = null; // default hosted /offer page
    expect((await validateForPublish(deps, product.id)).checks.find((c) => c.key === 'required_fields')).toMatchObject({ ok: true });
  });

  it('products owned by Nexus Luma need no third-party license document', async () => {
    const { deps, repo, product } = await readyProduct();
    repo.licenses.set(product.id, { product_id: product.id, supplier_name: 'Nexus Luma LLC', license_type: 'owned', permitted_uses: '', license_document_key: null, verification_status: 'verified' });
    const v = await validateForPublish(deps, product.id);
    expect(v.ok).toBe(true);
    expect(v.fixes.markOwned).toBe(false);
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
    await createCheckoutSession(deps, { slug: p.slug, price_cents: 1, amount: 1, unit_amount: 1 }, { clientKey: 'client', cookieHeader: null });
    const params = stripe.params[0];
    expect(params.line_items![0].price_data!.unit_amount).toBe(4900);
    expect(params.metadata!.product_id).toBe(p.id);
    expect(params.mode).toBe('payment');
    expect(params.customer_creation).toBe('always');
  });

  it('refuses drafts, samples, and Stripe prices that disagree with the product', async () => {
    const { deps, repo, stripe } = makeDeps();
    const draft = addProduct(repo, { status: 'draft' });
    const sample = addProduct(repo, { is_sample: true });
    const mismatched = addProduct(repo, { checkout_configuration_id: 'price_x' });
    stripe.prices.set('price_x', { id: 'price_x', unit_amount: 100, currency: 'usd', active: true, type: 'one_time' });
    await expect(createCheckoutSession(deps, { slug: draft.slug }, { clientKey: 'c', cookieHeader: null })).rejects.toMatchObject({ status: 404 });
    await expect(createCheckoutSession(deps, { slug: sample.slug }, { clientKey: 'c', cookieHeader: null })).rejects.toMatchObject({ status: 409 });
    await expect(createCheckoutSession(deps, { slug: mismatched.slug }, { clientKey: 'c', cookieHeader: null })).rejects.toMatchObject({ code: 'price_mismatch' });
  });

  it('uses a matching Stripe Price ID when configured', async () => {
    const { deps, repo, stripe } = makeDeps();
    const p = addProduct(repo, { checkout_configuration_id: 'price_ok' });
    stripe.prices.set('price_ok', { id: 'price_ok', unit_amount: 4900, currency: 'usd', active: true, type: 'one_time' });
    await createCheckoutSession(deps, { slug: p.slug }, { clientKey: 'c', cookieHeader: null });
    expect(stripe.params[0].line_items![0]).toEqual({ price: 'price_ok', quantity: 1 });
  });

  it('rate limits checkout creation', async () => {
    const { deps, repo } = makeDeps();
    const p = addProduct(repo);
    for (let i = 0; i < 20; i++) await createCheckoutSession(deps, { slug: p.slug }, { clientKey: 'flood', cookieHeader: null });
    await expect(createCheckoutSession(deps, { slug: p.slug }, { clientKey: 'flood', cookieHeader: null })).rejects.toMatchObject({ status: 429 });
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

describe('removing products', () => {
  it('deletes never-sold products and archives products with sales history', async () => {
    const { deps, repo } = makeDeps();
    const fresh = addProduct(repo, { status: 'draft' });
    const sold = addProduct(repo);
    await repo.upsertOrder({
      customer_id: null, stripe_customer_id: null, product_id: sold.id, stripe_checkout_session_id: 'cs_x', stripe_payment_intent_id: null, amount_cents: 4900, currency: 'usd',
      payment_status: 'paid', fulfillment_status: 'fulfilled', checkout_id: null, affiliate_id: null, click_id: null, attribution_note: null, subtotal_cents: 4900, discount_cents: 0,
      tax_cents: 0, stripe_charge_id: null, stripe_fee_cents: null, net_amount_cents: null, dispute_status: null, dispute_amount_cents: 0, dispute_fee_cents: 0, paid_at: null,
    });
    expect(await removeProduct(deps, 'admin', fresh.id)).toEqual({ outcome: 'deleted' });
    expect(repo.products.has(fresh.id)).toBe(false);
    expect(await removeProduct(deps, 'admin', sold.id)).toEqual({ outcome: 'archived' });
    expect(repo.products.get(sold.id)!.status).toBe('archived');
    expect(repo.auditLog.map((a) => a.action)).toEqual(expect.arrayContaining(['product.deleted', 'product.archived']));
    // An archived product can no longer be bought through its Pay URL.
    await expect(createCheckoutSession(deps, { slug: sold.slug }, { clientKey: 'c', cookieHeader: null })).rejects.toMatchObject({ status: 404 });
  });
});
