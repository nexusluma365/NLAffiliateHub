// Affiliate onboarding, Rewardful identity provisioning and per-product link enrollment.
//
// Rewardful facts this relies on (documented):
//  - POST /affiliates creates an affiliate (first_name, last_name, email, optional campaign_id).
//  - GET /affiliates?email= finds an existing one (prevents duplicate Rewardful identities).
//  - Each affiliate has link(s) with a `token`; visitors arriving with ?via=<token> on any page
//    running rw.js are tracked. A per-product link = product sales page + ?via=<token>.
//  - An affiliate belongs to ONE campaign, and the campaign defines the commission. Products are
//    therefore mapped to campaigns; an affiliate whose campaign differs from the product's mapped
//    campaign is flagged `campaign_conflict` instead of being given a link with misleading terms.
import { buildReferralUrl } from '../../shared/referral';
import { splitName } from '../clients/rewardful';
import type { RewardfulAffiliate } from '../clients/rewardful';
import type { Deps } from '../deps';
import { nowOf } from '../deps';
import { AppError, forbidden, notFound } from '../errors';
import { ProviderError } from '../errors';
import type { Affiliate, AffiliateProduct, Product, Profile } from '../repo/types';
import { notifyAffiliate, raiseAlert, resolveAlerts } from './notify';

export interface AuthUser {
  id: string;
  email: string;
  emailConfirmed: boolean;
}

export type OnboardResult =
  | { status: 'ready'; affiliateId: string; enrollment: AffiliateProduct | null }
  | { status: 'pending_approval'; affiliateId: string }
  | { status: 'email_unverified' }
  | { status: 'provisioning_failed'; affiliateId: string; retryable: boolean }
  | { status: 'suspended' };

/** Idempotent: safe to call on every dashboard load. */
export async function onboardAffiliate(deps: Deps, user: AuthUser, productId?: string): Promise<OnboardResult> {
  if (!user.emailConfirmed) return { status: 'email_unverified' };
  const profile = await deps.repo.getProfileByAuthUser(user.id);
  if (!profile) throw new AppError(409, 'profile_missing', 'Your account is still being set up. Please refresh in a moment.');

  let affiliate = (await deps.repo.getAffiliateByProfile(profile.id)) ?? (await deps.repo.createAffiliate(profile.id));
  if (affiliate.status === 'suspended' || affiliate.status === 'rejected') return { status: 'suspended' };

  if (affiliate.status === 'pending' && deps.config.autoApproveAffiliates) {
    affiliate = await deps.repo.updateAffiliate(affiliate.id, { status: 'active', approved_at: nowOf(deps).toISOString() });
    await deps.repo.audit(user.id, 'affiliate.auto_approved', 'affiliates', affiliate.id);
  }

  // Remember the selected product even while awaiting approval.
  const product = productId ? await deps.repo.getProductById(productId) : null;
  if (product && product.status === 'published' && !product.is_sample && !(await deps.repo.getEnrollment(affiliate.id, product.id))) {
    await deps.repo.upsertEnrollment({ affiliate_id: affiliate.id, product_id: product.id, enrollment_status: 'paused', referral_url: null, rewardful_campaign_id: null });
  }

  if (affiliate.status !== 'active') {
    await notifyAffiliate(deps, affiliate.id, {
      kind: 'application_received', title: 'Application received',
      body: 'Thanks for applying. An administrator reviews new affiliates; you will be notified when your links are ready.',
      dedupeKey: `application:${affiliate.id}`,
      email: { subject: 'We received your Nexus Luma affiliate application', paragraphs: ['Thanks for applying to the Nexus Luma affiliate program.', 'An administrator reviews new affiliates. We will email you as soon as your account is approved and your promotional links are ready.'] },
    }).catch((err) => deps.logger.warn('application notice failed', { err }));
    return { status: 'pending_approval', affiliateId: affiliate.id };
  }

  if (!affiliate.rewardful_affiliate_id || !affiliate.rewardful_link_token) {
    const result = await tryProvision(deps, profile, affiliate, product?.rewardful_campaign_id ?? undefined);
    if (!result.ok) return { status: 'provisioning_failed', affiliateId: affiliate.id, retryable: result.retryable };
    affiliate = result.affiliate;
  }

  await refreshEnrollmentLinks(deps, affiliate);
  const enrollment = product ? await enrollInProduct(deps, affiliate, product) : null;
  await notifyAffiliate(deps, affiliate.id, {
    kind: 'welcome', title: 'Your affiliate account is ready',
    body: 'Choose a product in the marketplace and copy your tracked link from its promotion center.',
    dedupeKey: `welcome:${affiliate.id}`,
    email: { subject: 'Welcome to the Nexus Luma affiliate program', paragraphs: ['Your affiliate account is ready and your tracking identity is set up.', 'Pick any product in the marketplace, copy your unique link from its promotion center and start sharing. Sales and commissions appear in your dashboard automatically.'], cta: { label: 'Choose a product', path: '/dashboard/marketplace' } },
  }).catch((err) => deps.logger.warn('welcome notice failed', { err }));
  return { status: 'ready', affiliateId: affiliate.id, enrollment };
}

/** Provision the Rewardful identity, recording failures for a safe retry (and raising an alert). */
async function tryProvision(deps: Deps, profile: Profile, affiliate: Affiliate, campaignId?: string):
  Promise<{ ok: true; affiliate: Affiliate } | { ok: false; retryable: boolean }> {
  try {
    const updated = await provisionRewardfulIdentity(deps, profile, affiliate, campaignId);
    await resolveAlerts(deps, ['provisioning:rewardful']);
    return { ok: true, affiliate: updated };
  } catch (err) {
    const retryable = err instanceof ProviderError ? err.retryable : false;
    await deps.repo.updateAffiliate(affiliate.id, { provisioning_status: 'failed', last_provision_error: (err as Error).message.slice(0, 500) });
    deps.logger.error('rewardful provisioning failed', { affiliateId: affiliate.id, err });
    await raiseAlert(deps, {
      dedupe_key: 'provisioning:rewardful',
      severity: 'warning',
      category: 'affiliates',
      title: 'Affiliate provisioning in Rewardful is failing',
      message: `Creating or linking a Rewardful affiliate failed: ${(err as Error).message}`,
      recommended_action: 'Check REWARDFUL_API_SECRET and the default campaign. Affiliates see a retry button; Admin → Affiliates shows the error per account.',
    });
    return { ok: false, retryable };
  }
}

/** Fill in links for enrollments created while the account was pending or before provisioning. */
async function refreshEnrollmentLinks(deps: Deps, affiliate: Affiliate) {
  for (const e of await deps.repo.listEnrollments(affiliate.id)) {
    if (!e.referral_url && e.enrollment_status !== 'removed') {
      const p = await deps.repo.getProductById(e.product_id);
      if (p) await enrollInProduct(deps, affiliate, p).catch((err) => deps.logger.warn('enrollment refresh failed', { err }));
    }
  }
}

export type AdminAffiliateAction = 'approve' | 'suspend' | 'reject' | 'reactivate';

/**
 * Admin status changes go through the server so that approval provisions the Rewardful identity,
 * issues links for products chosen while pending, and emails the affiliate.
 */
export async function setAffiliateStatus(deps: Deps, actorAuthId: string, affiliateId: string, action: AdminAffiliateAction) {
  let affiliate = await deps.repo.getAffiliateById(affiliateId);
  if (!affiliate) throw notFound('Affiliate not found.');
  const profile = await deps.repo.getProfileById(affiliate.user_id);
  if (!profile) throw notFound('Affiliate profile not found.');

  const next = action === 'approve' || action === 'reactivate' ? 'active' : action === 'suspend' ? 'suspended' : 'rejected';
  if (action === 'reject' && affiliate.status !== 'pending') throw new AppError(409, 'invalid_transition', 'Only pending applications can be rejected.');
  affiliate = await deps.repo.updateAffiliate(affiliate.id, { status: next, ...(next === 'active' && !affiliate.approved_at ? { approved_at: nowOf(deps).toISOString() } : {}) });
  await deps.repo.audit(actorAuthId, `affiliate.${action}`, 'affiliates', affiliate.id);

  let provisioning: 'ok' | 'failed' | 'skipped' = 'skipped';
  if (next === 'active') {
    if (!affiliate.rewardful_affiliate_id || !affiliate.rewardful_link_token) {
      const result = await tryProvision(deps, profile, affiliate);
      provisioning = result.ok ? 'ok' : 'failed';
      if (result.ok) affiliate = result.affiliate;
    } else provisioning = 'ok';
    if (provisioning === 'ok') await refreshEnrollmentLinks(deps, affiliate);
    await notifyAffiliate(deps, affiliate.id, {
      kind: 'approved', title: 'You are approved',
      body: 'Your affiliate account is active. Your promotional links are ready in My Products.',
      dedupeKey: `approved:${affiliate.id}:${affiliate.approved_at ?? ''}:${action}`,
      email: { subject: 'Your Nexus Luma affiliate account is approved', paragraphs: ['Your affiliate account has been approved.', 'Your unique promotional links are ready. Choose a product, copy your link and start sharing.'], cta: { label: 'Get my links', path: '/dashboard/my-products' } },
    }).catch((err) => deps.logger.warn('approval notice failed', { err }));
  } else {
    await notifyAffiliate(deps, affiliate.id, {
      kind: 'account_status', title: next === 'suspended' ? 'Account suspended' : 'Application not approved',
      body: next === 'suspended' ? 'Your affiliate account has been suspended. Contact support for details.' : 'Your affiliate application was not approved.',
      dedupeKey: `status:${affiliate.id}:${next}:${nowOf(deps).toISOString().slice(0, 10)}`,
      email: { subject: next === 'suspended' ? 'Your affiliate account has been suspended' : 'Update on your affiliate application', paragraphs: [next === 'suspended' ? `Your Nexus Luma affiliate account has been suspended. Please contact ${deps.config.supportEmail} for details.` : `Thank you for your interest. Your application was not approved at this time. Questions: ${deps.config.supportEmail}`] },
    }).catch((err) => deps.logger.warn('status notice failed', { err }));
  }
  return { status: affiliate.status, provisioning };
}

export async function provisionRewardfulIdentity(deps: Deps, profile: Profile, affiliate: Affiliate, preferredCampaignId?: string): Promise<Affiliate> {
  let rw: RewardfulAffiliate | null = affiliate.rewardful_affiliate_id
    ? await deps.rewardful.getAffiliate(affiliate.rewardful_affiliate_id)
    : await deps.rewardful.findAffiliateByEmail(profile.email);

  if (!rw) {
    const campaignId = preferredCampaignId ?? deps.config.defaultCampaignId;
    rw = await deps.rewardful.createAffiliate({ ...splitName(profile.full_name || profile.email), email: profile.email, ...(campaignId ? { campaign_id: campaignId } : {}) });
  }
  if (!rw.links?.length) rw = await deps.rewardful.getAffiliate(rw.id);
  const token = rw.links?.[0]?.token;
  if (!token) throw new ProviderError('rewardful', 200, 'affiliate has no referral link token', true);

  // Never let one local account claim a Rewardful identity already linked to another.
  const owner = await deps.repo.getAffiliateByRewardfulId(rw.id);
  if (owner && owner.id !== affiliate.id) throw new AppError(409, 'identity_conflict', 'This affiliate identity is already linked to another account. Contact support.');

  const updated = await deps.repo.updateAffiliate(affiliate.id, {
    rewardful_affiliate_id: rw.id,
    rewardful_link_token: token,
    rewardful_campaign_id: rw.campaign?.id ?? preferredCampaignId ?? deps.config.defaultCampaignId ?? null,
    payout_setup_status: rw.paypal_email || rw.wise_email ? 'complete' : 'not_started',
    provisioning_status: 'provisioned',
    last_provision_error: null,
  });
  await deps.repo.audit(profile.auth_user_id, 'affiliate.rewardful_provisioned', 'affiliates', affiliate.id, { rewardful_affiliate_id: rw.id });
  return updated;
}

export function productIsPromotable(deps: Deps, product: Product): { ok: true } | { ok: false; reason: string } {
  if (product.status !== 'published') return { ok: false, reason: 'This product is not currently available for promotion.' };
  if (product.is_sample) return { ok: false, reason: 'Sample listings cannot be promoted.' };
  if (!product.sales_page_url) return { ok: false, reason: 'This product has no sales page yet.' };
  let host: string;
  try {
    host = new URL(product.sales_page_url).hostname.toLowerCase();
  } catch {
    return { ok: false, reason: 'Invalid sales page URL.' };
  }
  if (!deps.config.trackedHosts.includes(host)) return { ok: false, reason: 'The sales page is not on a tracked domain.' };
  return { ok: true };
}

export async function enrollInProduct(deps: Deps, affiliate: Affiliate, product: Product): Promise<AffiliateProduct> {
  if (affiliate.status !== 'active') throw forbidden('Your affiliate account is not active yet.');
  if (!affiliate.rewardful_link_token) throw new AppError(409, 'not_provisioned', 'Your tracking identity is not ready yet. Please retry.');
  const check = productIsPromotable(deps, product);
  if (!check.ok) throw new AppError(409, 'not_promotable', check.reason);

  const productCampaign = product.rewardful_campaign_id ?? deps.config.defaultCampaignId ?? null;
  const conflict = Boolean(productCampaign && affiliate.rewardful_campaign_id && productCampaign !== affiliate.rewardful_campaign_id);

  return deps.repo.upsertEnrollment({
    affiliate_id: affiliate.id,
    product_id: product.id,
    enrollment_status: conflict ? 'campaign_conflict' : 'active',
    referral_url: conflict ? null : buildReferralUrl(product.sales_page_url!, affiliate.rewardful_link_token),
    rewardful_campaign_id: productCampaign,
  });
}

export async function requireActiveAffiliate(deps: Deps, user: AuthUser): Promise<{ profile: Profile; affiliate: Affiliate }> {
  const profile = await deps.repo.getProfileByAuthUser(user.id);
  if (!profile) throw notFound('Account not found.');
  const affiliate = await deps.repo.getAffiliateByProfile(profile.id);
  if (!affiliate) throw forbidden('You are not registered as an affiliate.');
  return { profile, affiliate };
}

export async function enrollForUser(deps: Deps, user: AuthUser, productId: string): Promise<AffiliateProduct> {
  const { affiliate } = await requireActiveAffiliate(deps, user);
  const product = await deps.repo.getProductById(productId);
  if (!product) throw notFound('Product not found.');
  return enrollInProduct(deps, affiliate, product);
}

/** One-time magic link into Rewardful's hosted affiliate portal (redirect immediately; expires in ~1 min). */
export async function portalUrlForUser(deps: Deps, user: AuthUser): Promise<string> {
  const { affiliate } = await requireActiveAffiliate(deps, user);
  if (!affiliate.rewardful_affiliate_id) throw new AppError(409, 'not_provisioned', 'Your affiliate portal is not ready yet.');
  return deps.rewardful.getSsoUrl(affiliate.rewardful_affiliate_id);
}
