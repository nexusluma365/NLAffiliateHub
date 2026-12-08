import { describe, expect, it } from 'vitest';
import { affiliateSignupSchema } from '../shared/schemas';
import { buildReferralUrl, isValidRewardfulToken } from '../shared/referral';
import { safeNextPath, promotionCenterPath } from '../shared/redirect';
import { isExistingAccountSignup, postAuthDestination, verificationRedirectUrl } from '../shared/signup';
import { ProviderError } from '../server/errors';
import { enrollForUser, onboardAffiliate, portalUrlForUser } from '../server/services/affiliates';
import { addAffiliateUser, addProduct, makeDeps } from './helpers';

const validSignup = {
  fullName: 'Alice Smith',
  email: 'Alice@Example.com',
  password: 'correct-horse-9',
  confirmPassword: 'correct-horse-9',
  website: 'https://alice.example',
  promoChannel: 'youtube',
  acceptTerms: true,
};

describe('1. affiliate registration', () => {
  it('validates a correct signup and normalises email', () => {
    const r = affiliateSignupSchema.safeParse(validSignup);
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.email).toBe('alice@example.com');
  });

  it('rejects mismatched passwords, weak passwords and missing terms', () => {
    expect(affiliateSignupSchema.safeParse({ ...validSignup, confirmPassword: 'nope-nope-1' }).success).toBe(false);
    expect(affiliateSignupSchema.safeParse({ ...validSignup, password: 'short', confirmPassword: 'short' }).success).toBe(false);
    expect(affiliateSignupSchema.safeParse({ ...validSignup, acceptTerms: false }).success).toBe(false);
    expect(affiliateSignupSchema.safeParse({ ...validSignup, website: 'javascript:alert(1)' }).success).toBe(false);
  });

  it('onboarding a verified affiliate provisions a Rewardful identity and stores the link token', async () => {
    const { deps, repo, rewardful } = makeDeps();
    const { user, affiliate } = addAffiliateUser(repo);
    const res = await onboardAffiliate(deps, user);
    expect(res.status).toBe('ready');
    const saved = repo.affiliates.get(affiliate.id)!;
    expect(saved.status).toBe('active');
    expect(saved.rewardful_affiliate_id).toBeTruthy();
    expect(isValidRewardfulToken(saved.rewardful_link_token!)).toBe(true);
    expect(rewardful.calls).toContain('createAffiliate');
  });

  it('does not provision before email verification', async () => {
    const { deps, repo, rewardful } = makeDeps();
    const { user } = addAffiliateUser(repo);
    const res = await onboardAffiliate(deps, { ...user, emailConfirmed: false });
    expect(res.status).toBe('email_unverified');
    expect(rewardful.calls).toHaveLength(0);
  });

  it('holds affiliates for approval when auto-approve is off', async () => {
    const { deps, repo, rewardful } = makeDeps({ autoApproveAffiliates: false });
    const { user } = addAffiliateUser(repo);
    const res = await onboardAffiliate(deps, user);
    expect(res.status).toBe('pending_approval');
    expect(rewardful.calls).toHaveLength(0);
  });
});

describe('2. duplicate registration', () => {
  it('detects Supabase "already registered" signups (empty identities)', () => {
    expect(isExistingAccountSignup({ user: { identities: [] } })).toBe(true);
    expect(isExistingAccountSignup({ user: { identities: [{ id: 'x' }] } })).toBe(false);
  });

  it('reuses an existing Rewardful affiliate with the same email instead of creating a duplicate', async () => {
    const { deps, repo, rewardful } = makeDeps();
    const existing = await rewardful.createAffiliate({ first_name: 'Alice', last_name: 'Smith', email: 'alice@example.com' });
    rewardful.calls = [];
    const { user, affiliate } = addAffiliateUser(repo);
    await onboardAffiliate(deps, user);
    expect(rewardful.calls).not.toContain('createAffiliate');
    expect(repo.affiliates.get(affiliate.id)!.rewardful_affiliate_id).toBe(existing.id);
  });

  it('refuses to link one Rewardful identity to two local accounts', async () => {
    const { deps, repo, rewardful } = makeDeps();
    const rw = await rewardful.createAffiliate({ first_name: 'Alice', last_name: 'S', email: 'alice@example.com' });
    addAffiliateUser(repo, 'someone@example.com', { status: 'active', rewardful_affiliate_id: rw.id, rewardful_link_token: rw.links![0].token });
    const { user, affiliate } = addAffiliateUser(repo, 'alice@example.com');
    const res = await onboardAffiliate(deps, user);
    expect(res.status).toBe('provisioning_failed');
    expect(repo.affiliates.get(affiliate.id)!.rewardful_affiliate_id).toBeNull();
  });
});

describe('3. product selection survives signup', () => {
  it('carries the product through the verification redirect and lands on its promotion center', () => {
    const productId = '0b7c9a2e-5d4f-4e3a-9b1c-2d3e4f5a6b7c';
    const verifyUrl = new URL(verificationRedirectUrl('https://app.nexusluma.test', productId));
    expect(verifyUrl.searchParams.get('product')).toBe(productId);
    expect(postAuthDestination({ productId: verifyUrl.searchParams.get('product') })).toBe(`/dashboard/product/${productId}`);
  });

  it('rejects open redirects in the return destination', () => {
    for (const bad of ['https://evil.com', '//evil.com', '/\\evil.com', '/%2F%2Fevil.com', 'javascript:alert(1)', '/admin', '/dashboard/../admin', '/dashboardx']) {
      expect(safeNextPath(bad)).toBe('/dashboard');
    }
    expect(safeNextPath('/dashboard/product/abc')).toBe('/dashboard/product/abc');
    expect(promotionCenterPath('not-a-uuid')).toBe('/dashboard');
  });

  it('enrolls the originally selected product during onboarding', async () => {
    const { deps, repo } = makeDeps();
    const product = addProduct(repo);
    const { user } = addAffiliateUser(repo);
    const res = await onboardAffiliate(deps, user, product.id);
    expect(res.status).toBe('ready');
    if (res.status === 'ready') {
      expect(res.enrollment?.product_id).toBe(product.id);
      expect(res.enrollment?.enrollment_status).toBe('active');
    }
  });

  it('remembers the product while pending approval and issues the link after approval', async () => {
    const { deps, repo } = makeDeps({ autoApproveAffiliates: false });
    const product = addProduct(repo);
    const { user, affiliate } = addAffiliateUser(repo);
    expect((await onboardAffiliate(deps, user, product.id)).status).toBe('pending_approval');
    const pending = await repo.getEnrollment(affiliate.id, product.id);
    expect(pending?.enrollment_status).toBe('paused');
    expect(pending?.referral_url).toBeNull();

    await repo.updateAffiliate(affiliate.id, { status: 'active' }); // admin approves
    expect((await onboardAffiliate(deps, user)).status).toBe('ready');
    const live = await repo.getEnrollment(affiliate.id, product.id);
    expect(live?.enrollment_status).toBe('active');
    expect(live?.referral_url).toContain('via=');
  });
});

describe('4. referral links', () => {
  it('builds a tracked link to the product sales page', async () => {
    const { deps, repo } = makeDeps();
    const product = addProduct(repo, { sales_page_url: 'https://app.nexusluma.test/offer/focus?utm_source=x' });
    const { user } = addAffiliateUser(repo);
    const res = await onboardAffiliate(deps, user, product.id);
    if (res.status !== 'ready') throw new Error('expected ready');
    const url = new URL(res.enrollment!.referral_url!);
    expect(url.origin + url.pathname).toBe('https://app.nexusluma.test/offer/focus');
    expect(url.searchParams.get('utm_source')).toBe('x');
    expect(isValidRewardfulToken(url.searchParams.get('via')!)).toBe(true);
  });

  it('builds distinct tracked links for multiple product sales pages', async () => {
    const { deps, repo } = makeDeps();
    const { user } = addAffiliateUser(repo);
    await onboardAffiliate(deps, user);
    const first = addProduct(repo, { slug: 'first-offer', sales_page_url: 'https://app.nexusluma.test/offer/first-offer' });
    const second = addProduct(repo, { slug: 'second-offer', sales_page_url: 'https://app.nexusluma.test/offer/second-offer' });

    const firstEnrollment = await enrollForUser(deps, user, first.id);
    const secondEnrollment = await enrollForUser(deps, user, second.id);
    const firstUrl = new URL(firstEnrollment.referral_url!);
    const secondUrl = new URL(secondEnrollment.referral_url!);

    expect(firstUrl.pathname).toBe('/offer/first-offer');
    expect(secondUrl.pathname).toBe('/offer/second-offer');
    expect(firstUrl.searchParams.get('via')).toBeTruthy();
    expect(secondUrl.searchParams.get('via')).toBe(firstUrl.searchParams.get('via'));
  });

  it('rejects bad tokens and non-https pages', () => {
    expect(() => buildReferralUrl('https://a.com', 'bad token!')).toThrow();
    expect(() => buildReferralUrl('http://a.com', 'tok')).toThrow();
  });

  it('refuses links for drafts, samples, or untracked domains', async () => {
    const { deps, repo } = makeDeps();
    const { user } = addAffiliateUser(repo);
    await onboardAffiliate(deps, user);
    const draft = addProduct(repo, { status: 'draft' });
    const sample = addProduct(repo, { is_sample: true });
    const untracked = addProduct(repo, { sales_page_url: 'https://elsewhere.example/p' });
    for (const p of [draft, sample, untracked]) await expect(enrollForUser(deps, user, p.id)).rejects.toThrow();
  });

  it('flags a campaign conflict instead of issuing a link with misleading terms', async () => {
    const { deps, repo } = makeDeps();
    const { user } = addAffiliateUser(repo);
    await onboardAffiliate(deps, user); // provisioned into camp_default
    const other = addProduct(repo, { rewardful_campaign_id: 'camp_premium' });
    const e = await enrollForUser(deps, user, other.id);
    expect(e.enrollment_status).toBe('campaign_conflict');
    expect(e.referral_url).toBeNull();
  });
});

describe('5. affiliate isolation (server side; DB RLS covered by npm run test:db)', () => {
  it('enrollment and portal access always resolve to the caller’s own affiliate record', async () => {
    const { deps, repo } = makeDeps();
    const product = addProduct(repo);
    const a = addAffiliateUser(repo, 'a@example.com');
    const b = addAffiliateUser(repo, 'b@example.com');
    await onboardAffiliate(deps, a.user);
    await onboardAffiliate(deps, b.user);
    const eB = await enrollForUser(deps, b.user, product.id);
    expect(eB.affiliate_id).toBe(b.affiliate.id);
    expect(eB.referral_url).toContain(repo.affiliates.get(b.affiliate.id)!.rewardful_link_token!);
    expect(eB.referral_url).not.toContain(repo.affiliates.get(a.affiliate.id)!.rewardful_link_token!);
    const portal = await portalUrlForUser(deps, b.user);
    expect(portal).toContain(repo.affiliates.get(b.affiliate.id)!.rewardful_affiliate_id!);
  });
});

describe('19. failed third-party API calls (affiliate provisioning)', () => {
  it('records a retryable provisioning failure and succeeds on retry', async () => {
    const { deps, repo, rewardful } = makeDeps();
    const { user, affiliate } = addAffiliateUser(repo);
    rewardful.fail = new ProviderError('rewardful', 503, 'unavailable', true);
    const first = await onboardAffiliate(deps, user);
    expect(first).toMatchObject({ status: 'provisioning_failed', retryable: true });
    expect(repo.affiliates.get(affiliate.id)!.provisioning_status).toBe('failed');

    rewardful.fail = null;
    expect((await onboardAffiliate(deps, user)).status).toBe('ready');
    expect(repo.affiliates.get(affiliate.id)!.provisioning_status).toBe('provisioned');
    expect(repo.affiliates.get(affiliate.id)!.last_provision_error).toBeNull();
  });
});
