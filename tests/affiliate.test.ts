// Test A (registration) and Test B (product selection) at the service level.
// Database-level guarantees (RLS isolation, the selection limit under concurrency) are verified
// against real PostgreSQL by `npm run test:db` (supabase/tests/ledger_test.sql + scripts/test-db.sh).
import { describe, expect, it } from 'vitest';
import { affiliateSignupSchema } from '../shared/schemas';
import { buildTrackingLink, parsePublicId } from '../shared/referral';
import { safeNextPath, promotionCenterPath } from '../shared/redirect';
import { isExistingAccountSignup, postAuthDestination, verificationRedirectUrl } from '../shared/signup';
import { onboardAffiliate, removeProductForUser, selectProductForUser, setAffiliateStatus } from '../server/services/affiliates';
import { APP, addAffiliateUser, addProduct, makeDeps } from './helpers';

const validSignup = {
  fullName: 'Alice Smith',
  email: 'Alice@Example.com',
  password: 'correct-horse-9',
  confirmPassword: 'correct-horse-9',
  website: 'https://alice.example',
  promoChannel: 'youtube',
  acceptTerms: true,
};

async function activeAffiliate(email = 'alice@example.com') {
  const ctx = makeDeps();
  const { user, affiliate, profile } = addAffiliateUser(ctx.repo, email);
  await onboardAffiliate(ctx.deps, user);
  return { ...ctx, user, affiliate, profile };
}

describe('Test A — affiliate registration', () => {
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

  it('the quick signup needs only name, email, password and terms (channel/website optional)', () => {
    expect(affiliateSignupSchema.safeParse({ fullName: 'Al Smith', email: 'al@example.com', password: 'abcdefgh12', acceptTerms: true }).success).toBe(true);
    expect(affiliateSignupSchema.safeParse({ fullName: 'Al Smith', email: 'al@example.com', password: 'abcdefgh12', promoChannel: '', website: '', acceptTerms: true }).success).toBe(true);
    expect(affiliateSignupSchema.safeParse({ fullName: 'Al Smith', email: 'al@example.com', password: 'short1', acceptTerms: true }).success).toBe(false);
  });

  it('detects Supabase "already registered" signups (duplicate email)', () => {
    expect(isExistingAccountSignup({ user: { identities: [] } })).toBe(true);
    expect(isExistingAccountSignup({ user: { identities: [{}] } })).toBe(false);
  });

  it('does not activate before email verification', async () => {
    const { deps, repo } = makeDeps();
    const { user, affiliate } = addAffiliateUser(repo);
    expect((await onboardAffiliate(deps, { ...user, emailConfirmed: false })).status).toBe('email_unverified');
    expect(repo.affiliates.get(affiliate.id)!.status).toBe('pending');
  });

  it('verified affiliates are activated (auto-approve) and keep a permanent NL-AF id', async () => {
    const { deps, repo, user, affiliate, mailer } = await activeAffiliate();
    const a = repo.affiliates.get(affiliate.id)!;
    expect(a.status).toBe('active');
    expect(a.public_id).toMatch(/^NL-AF-\d{6}$/);
    expect(mailer.sent.filter((m) => m.subject.includes('Welcome'))).toHaveLength(1);
    // Onboarding is idempotent: no second account, no new id, no second welcome email.
    const again = await onboardAffiliate(deps, user);
    expect(again).toMatchObject({ status: 'ready', affiliateId: affiliate.id, publicId: a.public_id });
    expect(repo.affiliates.size).toBe(1);
    expect(mailer.sent.filter((m) => m.subject.includes('Welcome'))).toHaveLength(1);
  });

  it('holds affiliates for approval when auto-approve is off; admin approval activates them', async () => {
    const { deps, repo, mailer } = makeDeps({ autoApproveAffiliates: false });
    const { user, affiliate } = addAffiliateUser(repo);
    expect((await onboardAffiliate(deps, user)).status).toBe('pending_approval');
    expect(mailer.sent.some((m) => m.subject.includes('received your'))).toBe(true);
    await expect(selectProductForUser(deps, user, addProduct(repo).id)).rejects.toMatchObject({ status: 403 });
    expect(await setAffiliateStatus(deps, 'admin', affiliate.id, 'approve')).toEqual({ status: 'active' });
    expect(mailer.sent.some((m) => m.subject.includes('is approved'))).toBe(true);
    await expect(setAffiliateStatus(deps, 'admin', affiliate.id, 'reject')).rejects.toThrow('Only pending');
  });

  it('a suspended affiliate is told so and cannot select products', async () => {
    const { deps, repo, user, affiliate } = await activeAffiliate();
    await setAffiliateStatus(deps, 'admin', affiliate.id, 'suspend', 'Spam');
    expect(repo.affiliates.get(affiliate.id)).toMatchObject({ status: 'suspended', status_reason: 'Spam' });
    expect((await onboardAffiliate(deps, user)).status).toBe('suspended');
    await expect(selectProductForUser(deps, user, addProduct(repo).id)).rejects.toMatchObject({ status: 403 });
  });

  it('carries a product chosen before signup through verification and selects it', async () => {
    const productId = '0b7c9a2e-5d4f-4e3a-9b1c-2d3e4f5a6b7c';
    const verifyUrl = new URL(verificationRedirectUrl(APP, productId));
    expect(postAuthDestination({ productId: verifyUrl.searchParams.get('product') })).toBe(`/dashboard/product/${productId}`);
    const { deps, repo } = makeDeps();
    const p = addProduct(repo, { id: productId });
    const { user, affiliate } = addAffiliateUser(repo);
    const r = await onboardAffiliate(deps, user, p.id);
    expect(r.status).toBe('ready');
    expect((await repo.getEnrollment(affiliate.id, p.id))?.enrollment_status).toBe('active');
  });

  it('rejects open redirects in the return destination', () => {
    for (const bad of ['https://evil.com', '//evil.com', '/\\evil.com', '/%2F%2Fevil.com', 'javascript:alert(1)', '/admin', '/dashboard/../admin', '/dashboardx']) {
      expect(safeNextPath(bad)).toBe('/dashboard');
    }
    expect(safeNextPath('/dashboard/product/abc')).toBe('/dashboard/product/abc');
    expect(promotionCenterPath('not-a-uuid')).toBe('/dashboard');
  });
});

describe('Test B — product selection (max two) and tracking links', () => {
  it('generates a unique /go link per product with the affiliate id', async () => {
    const { deps, repo, user, affiliate } = await activeAffiliate();
    const credit = addProduct(repo, { slug: 'smart-credit', price_cents: 9700, commission_value: 5000 });
    const skills = addProduct(repo, { slug: 'digital-skills', price_cents: 102_700, commission_value: 3000 });
    const a = repo.affiliates.get(affiliate.id)!;
    const e1 = await selectProductForUser(deps, user, credit.id);
    const e2 = await selectProductForUser(deps, user, skills.id);
    expect(e1.referral_url).toBe(`${APP}/go/smart-credit?ref=${a.public_id}`);
    expect(e2.referral_url).toBe(`${APP}/go/digital-skills?ref=${a.public_id}`);
    expect(e1.referral_url).not.toBe(e2.referral_url);
  });

  it('enforces the two-product limit and explains it', async () => {
    const { deps, repo, user } = await activeAffiliate();
    const [p1, p2, p3] = [addProduct(repo), addProduct(repo), addProduct(repo)];
    await selectProductForUser(deps, user, p1.id);
    await selectProductForUser(deps, user, p2.id);
    await selectProductForUser(deps, user, p2.id); // re-selecting an active product is not a new slot
    await expect(selectProductForUser(deps, user, p3.id)).rejects.toMatchObject({ status: 409, code: 'selection_limit' });
  });

  it('replaces a product atomically and keeps the removed selection in history', async () => {
    const { deps, repo, user, affiliate } = await activeAffiliate();
    const [p1, p2, p3] = [addProduct(repo), addProduct(repo), addProduct(repo)];
    await selectProductForUser(deps, user, p1.id);
    await selectProductForUser(deps, user, p2.id);
    await selectProductForUser(deps, user, p3.id, p2.id);
    const rows = await repo.listEnrollments(affiliate.id);
    expect(rows.filter((r) => r.enrollment_status === 'active').map((r) => r.product_id).sort()).toEqual([p1.id, p3.id].sort());
    expect(rows.find((r) => r.product_id === p2.id)).toMatchObject({ enrollment_status: 'removed' });
    expect(repo.auditLog.some((l) => l.action === 'affiliate.product_replaced')).toBe(true);
  });

  it('removing a product frees a slot; re-selecting restores the same link', async () => {
    const { deps, repo, user, affiliate } = await activeAffiliate();
    const [p1, p2, p3] = [addProduct(repo), addProduct(repo), addProduct(repo)];
    const first = await selectProductForUser(deps, user, p1.id);
    await selectProductForUser(deps, user, p2.id);
    expect(await removeProductForUser(deps, user, p1.id)).toEqual({ removed: true });
    await selectProductForUser(deps, user, p3.id);
    await removeProductForUser(deps, user, p3.id);
    const again = await selectProductForUser(deps, user, p1.id);
    expect(again.referral_url).toBe(first.referral_url);
    expect(again.id).toBe(first.id);
    expect((await repo.listEnrollments(affiliate.id)).length).toBe(3);
  });

  it('refuses drafts, samples and sales pages on foreign domains', async () => {
    const { deps, repo, user } = await activeAffiliate();
    await expect(selectProductForUser(deps, user, addProduct(repo, { status: 'draft' }).id)).rejects.toMatchObject({ code: 'not_promotable' });
    await expect(selectProductForUser(deps, user, addProduct(repo, { is_sample: true }).id)).rejects.toMatchObject({ code: 'not_promotable' });
    await expect(selectProductForUser(deps, user, addProduct(repo, { sales_page_url: 'https://evil.example/offer' }).id)).rejects.toMatchObject({ code: 'not_promotable' });
  });

  it('builds and parses links safely', () => {
    expect(buildTrackingLink(APP, 'smart-credit', 'nl-af-000123')).toBe(`${APP}/go/smart-credit?ref=NL-AF-000123`);
    expect(() => buildTrackingLink(APP, 'Bad Slug', 'NL-AF-000123')).toThrow();
    expect(() => buildTrackingLink(APP, 'ok', 'NL-AF-12')).toThrow();
    expect(parsePublicId(' nl-af-000123 ')).toBe('NL-AF-000123');
    expect(parsePublicId('NL-AF-000123<script>')).toBeNull();
  });

  it('isolation: every action resolves to the caller’s own affiliate record', async () => {
    const { deps, repo, user } = await activeAffiliate('alice@example.com');
    const bob = addAffiliateUser(repo, 'bob@example.com');
    await onboardAffiliate(deps, bob.user);
    const p = addProduct(repo);
    await selectProductForUser(deps, user, p.id);
    expect(await repo.getEnrollment(bob.affiliate.id, p.id)).toBeNull();
    // Bob removing "Alice's" product only touches Bob's own (non-existent) selection.
    expect(await removeProductForUser(deps, bob.user, p.id)).toEqual({ removed: false });
    expect((await repo.listEnrollments([...repo.affiliates.values()].find((a) => a.id !== bob.affiliate.id)!.id))[0].enrollment_status).toBe('active');
  });
});
