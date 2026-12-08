// Acceptance journeys A–E exercised end-to-end through the real server services with
// in-memory persistence and provider fakes. Live provider behaviour (Stripe, Rewardful,
// R2, Supabase Auth email) still requires credentials — see docs/ACCEPTANCE.md.
import { describe, expect, it } from 'vitest';
import { affiliateSignupSchema } from '../shared/schemas';
import { buildReferralUrl, sanitizeReferralId } from '../shared/referral';
import { postAuthDestination, verificationRedirectUrl } from '../shared/signup';
import { mapCommissionStatus } from '../shared/commissionStatus';
import { onboardAffiliate } from '../server/services/affiliates';
import { createCheckoutSession } from '../server/services/checkout';
import { createDownloadUrl, describeDownloads } from '../server/services/downloads';
import { listMarketplace } from '../server/services/marketplace';
import { publishProduct } from '../server/services/publish';
import { processRewardfulEvent } from '../server/services/rewardfulWebhook';
import { processStripeEvent } from '../server/services/stripeWebhook';
import { registerUploadedAsset, requestUpload } from '../server/services/uploads';
import { addAffiliateUser, addProduct, makeDeps, paidSession, stripeEvent } from './helpers';

describe('Journey A — new affiliate: homepage → offer → register → promotion center', () => {
  it('keeps the selected product through registration and lands on its promotion center with a tracked link', async () => {
    const { deps, repo } = makeDeps();
    const product = addProduct(repo, { name: 'Focus Workbook' });
    // "Explore Affiliate Offers" → marketplace lists the product
    const { items } = await listMarketplace(deps, {});
    const chosen = items.find((i) => i.id === product.id)!;
    expect(chosen).toBeTruthy();
    // "Sign Up to Promote" → /affiliate/signup?product=<id>; form validates; verification link carries the product
    expect(affiliateSignupSchema.safeParse({ fullName: 'New Person', email: 'new@example.com', password: 'longpassword1', confirmPassword: 'longpassword1', promoChannel: 'youtube', acceptTerms: true }).success).toBe(true);
    const verify = new URL(verificationRedirectUrl('https://app.nexusluma.test', chosen.id));
    // after verification + login
    const destination = postAuthDestination({ productId: verify.searchParams.get('product') });
    expect(destination).toBe(`/dashboard/product/${chosen.id}`);
    // promotion center runs onboarding for that product
    const { user } = addAffiliateUser(repo, 'new@example.com');
    const res = await onboardAffiliate(deps, user, chosen.id);
    expect(res.status).toBe('ready');
    if (res.status === 'ready') expect(res.enrollment?.referral_url).toMatch(/via=/);
  });
});

describe('Journey B — existing affiliate copies their link and opens the right sales page', () => {
  it('My Products exposes the backend referral URL, which targets the product sales page with their token', async () => {
    const { deps, repo } = makeDeps();
    const product = addProduct(repo, { sales_page_url: 'https://app.nexusluma.test/offer/focus-workbook' });
    const { user, affiliate } = addAffiliateUser(repo);
    await onboardAffiliate(deps, user, product.id);
    const [enrollment] = await repo.listEnrollments(affiliate.id);
    const token = repo.affiliates.get(affiliate.id)!.rewardful_link_token!;
    expect(enrollment.referral_url).toBe(buildReferralUrl(product.sales_page_url!, token));
    const url = new URL(enrollment.referral_url!);
    expect(`${url.origin}${url.pathname}`).toBe(product.sales_page_url); // correct sales page
    expect(enrollment.referral_url).not.toBe(product.sales_page_url); // never the untracked URL
  });
});

describe('Journey C — customer follows an affiliate link, pays, and downloads', () => {
  it('referral → server-priced checkout → verified webhook → emailed token → signed download URL', async () => {
    const { deps, repo, stripe, mailer } = makeDeps();
    const product = addProduct(repo, { price_cents: 4900 });
    await repo.insertAsset({ product_id: product.id, asset_type: 'deliverable', storage_key: `products/${product.id}/deliverable/f.zip`, file_name: 'f.zip', mime_type: 'application/zip', file_size: 10, verified: true });
    const referral = sanitizeReferralId('7f0a9b3c-1d2e-4f50-8a6b-9c0d1e2f3a4b')!; // Rewardful.referral set by ?via= visit
    await createCheckoutSession(deps, { slug: product.slug, referral }, 'visitor');
    expect(stripe.sessions[0].client_reference_id).toBe(referral);
    expect(stripe.sessions[0].line_items![0].price_data!.unit_amount).toBe(4900);
    await processStripeEvent(deps, stripeEvent('evt_c', 'checkout.session.completed', paidSession(product.id, { client_reference_id: referral })));
    const order = (await repo.getOrderBySession('cs_test_paid_1'))!;
    const token = /token=([A-Za-z0-9_-]+)/.exec(mailer.sent[0].text)![1];
    const files = await describeDownloads(deps, { orderId: order.id, token }, null);
    const { url } = await createDownloadUrl(deps, { orderId: order.id, token, assetId: files.files[0].id }, null, 'ip');
    expect(url).toContain('X-Amz-Signature');
  });
});

describe('Journey D — administrator creates, uploads, configures, publishes, and sees it listed', () => {
  it('a draft becomes visible in the marketplace only after upload + license + publish checks pass', async () => {
    const { deps, repo, storage } = makeDeps();
    const product = addProduct(repo, { status: 'draft', name: 'Admin Created' });
    expect((await listMarketplace(deps, {})).items.some((i) => i.id === product.id)).toBe(false);
    // upload deliverable through the presigned flow
    const up = await requestUpload(deps, 'admin', { productId: product.id, assetType: 'deliverable', fileName: 'course.zip', mimeType: 'application/zip', fileSize: 500 });
    storage.objects.set(`private:${up.storageKey}`, { size: 500, contentType: 'application/zip' });
    await registerUploadedAsset(deps, 'admin', { productId: product.id, assetType: 'deliverable', storageKey: up.storageKey, fileName: 'course.zip' });
    // license
    repo.licenses.set(product.id, { product_id: product.id, supplier_name: 'Owner', license_type: 'Commercial', permitted_uses: 'Resale', license_document_key: 'doc.pdf', verification_status: 'verified' });
    const res = await publishProduct(deps, 'admin', product.id);
    expect(res.published).toBe(true);
    expect((await listMarketplace(deps, {})).items.some((i) => i.id === product.id)).toBe(true);
  });
});

describe('Journey E — attributed sale shows the right commission status', () => {
  it('Rewardful conversion + commission webhooks update the affiliate-visible status through its lifecycle', async () => {
    const { deps, repo } = makeDeps();
    const product = addProduct(repo);
    const { user, affiliate } = addAffiliateUser(repo);
    await onboardAffiliate(deps, user, product.id);
    const rwId = repo.affiliates.get(affiliate.id)!.rewardful_affiliate_id!;
    const referral = '7f0a9b3c-1d2e-4f50-8a6b-9c0d1e2f3a4b';
    await processStripeEvent(deps, stripeEvent('evt_e', 'checkout.session.completed', paidSession(product.id, { client_reference_id: referral })));
    await processRewardfulEvent(deps, { event: { id: 'r1', type: 'referral.converted' }, object: { id: referral, affiliate: { id: rwId } } });
    const sale = { id: 's1', affiliate: { id: rwId }, referral: { id: referral } };
    const steps: [string, Record<string, unknown>, string][] = [
      ['commission.created', { state: 'pending' }, 'pending'],
      ['commission.updated', { state: 'due' }, 'approved'],
      ['commission.paid', { state: 'paid', paid_at: '2027-01-15T00:00:00Z' }, 'paid'],
    ];
    for (const [i, [type, patch, expected]] of steps.entries()) {
      await processRewardfulEvent(deps, { event: { id: `c${i}`, type }, object: { id: 'com_e', amount: 1960, currency: 'usd', sale, ...patch } });
      const snap = repo.commissions.get('com_e')!;
      expect(snap.status).toBe(expected);
      expect(snap).toMatchObject({ affiliate_id: affiliate.id, product_id: product.id });
    }
    expect(mapCommissionStatus({ state: 'paid' })).not.toBe('paid'); // never paid without provider timestamp
  });
});
