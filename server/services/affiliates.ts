// Affiliate onboarding, product selection (max N active, enforced by the database) and
// tracking-link generation. Tracking is first-party: every link is
//   <APP_BASE_URL>/go/<product-slug>?ref=<NL-AF-000123>
// and is recorded by netlify/functions/go.ts.
import { buildTrackingLink } from '../../shared/referral';
import type { Deps } from '../deps';
import { baseUrl, nowOf } from '../deps';
import { AppError, forbidden, notFound } from '../errors';
import { SelectionLimitError, type Affiliate, type AffiliateProduct, type Product, type Profile } from '../repo/types';
import { notifyAffiliate } from './notify';

export interface AuthUser {
  id: string;
  email: string;
  emailConfirmed: boolean;
}

export type OnboardResult =
  | { status: 'ready'; affiliateId: string; publicId: string; enrollment: AffiliateProduct | null }
  | { status: 'pending_approval'; affiliateId: string; publicId: string }
  | { status: 'email_unverified' }
  | { status: 'suspended' };

/** Idempotent: safe to call on every dashboard load and after email verification. */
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

  if (affiliate.status !== 'active') {
    await notifyAffiliate(deps, affiliate.id, {
      kind: 'application_received', title: 'Application received',
      body: 'Thanks for applying. An administrator reviews new affiliates; you will be notified when your account is approved.',
      dedupeKey: `application:${affiliate.id}`,
      email: { subject: 'We received your Nexus Luma affiliate application', paragraphs: ['Thanks for applying to the Nexus Luma affiliate program.', 'An administrator reviews new affiliates. We will email you as soon as your account is approved so you can choose your products and get your links.'] },
    }).catch((err) => deps.logger.warn('application notice failed', { err }));
    return { status: 'pending_approval', affiliateId: affiliate.id, publicId: affiliate.public_id };
  }

  // A product chosen before signup ("Promote this product") is selected now, if a slot is free.
  let enrollment: AffiliateProduct | null = null;
  if (productId) {
    enrollment = await selectProduct(deps, affiliate, productId).catch((err) => {
      deps.logger.info('pre-signup product not selected', { productId, reason: (err as Error).message });
      return null;
    });
  }
  await notifyAffiliate(deps, affiliate.id, {
    kind: 'welcome', title: 'Your affiliate account is ready',
    body: `Your affiliate ID is ${affiliate.public_id}. Choose up to two products and copy your tracking links.`,
    dedupeKey: `welcome:${affiliate.id}`,
    email: {
      subject: 'Welcome to the Nexus Luma affiliate program',
      paragraphs: [`Your affiliate account is ready. Your affiliate ID is ${affiliate.public_id}.`, 'Choose up to two products to promote, copy your unique tracking links and start sharing. Clicks, sales and commissions appear in your dashboard automatically.'],
      cta: { label: 'Choose my products', path: '/dashboard/marketplace' },
    },
  }).catch((err) => deps.logger.warn('welcome notice failed', { err }));
  return { status: 'ready', affiliateId: affiliate.id, publicId: affiliate.public_id, enrollment };
}

export type AdminAffiliateAction = 'approve' | 'suspend' | 'reject' | 'reactivate';

/** Admin status changes go through the server so the affiliate is notified and the change is audited. */
export async function setAffiliateStatus(deps: Deps, actorAuthId: string, affiliateId: string, action: AdminAffiliateAction, reason?: string) {
  let affiliate = await deps.repo.getAffiliateById(affiliateId);
  if (!affiliate) throw notFound('Affiliate not found.');
  const next = action === 'approve' || action === 'reactivate' ? 'active' : action === 'suspend' ? 'suspended' : 'rejected';
  if (action === 'reject' && affiliate.status !== 'pending') throw new AppError(409, 'invalid_transition', 'Only pending applications can be rejected.');
  affiliate = await deps.repo.updateAffiliate(affiliate.id, {
    status: next,
    status_reason: next === 'active' ? null : (reason?.slice(0, 500) ?? null),
    ...(next === 'active' && !affiliate.approved_at ? { approved_at: nowOf(deps).toISOString() } : {}),
  });
  await deps.repo.audit(actorAuthId, `affiliate.${action}`, 'affiliates', affiliate.id, reason ? { reason } : {});

  if (next === 'active') {
    await notifyAffiliate(deps, affiliate.id, {
      kind: 'approved', title: 'You are approved',
      body: 'Your affiliate account is active. Choose your products and copy your tracking links.',
      dedupeKey: `approved:${affiliate.id}:${affiliate.approved_at ?? ''}:${action}`,
      email: { subject: 'Your Nexus Luma affiliate account is approved', paragraphs: ['Your affiliate account is active.', `Your affiliate ID is ${affiliate.public_id}. Choose up to two products and your unique tracking links are created instantly.`], cta: { label: 'Choose my products', path: '/dashboard/marketplace' } },
    }).catch((err) => deps.logger.warn('approval notice failed', { err }));
  } else {
    await notifyAffiliate(deps, affiliate.id, {
      kind: 'account_status', title: next === 'suspended' ? 'Account suspended' : 'Application not approved',
      body: next === 'suspended' ? 'Your affiliate account has been suspended. Your links no longer earn commissions. Contact support for details.' : 'Your affiliate application was not approved.',
      dedupeKey: `status:${affiliate.id}:${next}:${nowOf(deps).toISOString().slice(0, 10)}`,
      email: { subject: next === 'suspended' ? 'Your affiliate account has been suspended' : 'Update on your affiliate application', paragraphs: [next === 'suspended' ? `Your Nexus Luma affiliate account has been suspended. Please contact ${deps.config.supportEmail} for details.` : `Thank you for your interest. Your application was not approved at this time. Questions: ${deps.config.supportEmail}`] },
    }).catch((err) => deps.logger.warn('status notice failed', { err }));
  }
  return { status: affiliate.status };
}

export function productIsPromotable(deps: Deps, product: Product): { ok: true } | { ok: false; reason: string } {
  if (product.status !== 'published') return { ok: false, reason: 'This product is not currently available for promotion.' };
  if (product.is_sample) return { ok: false, reason: 'Sample listings cannot be promoted.' };
  if (product.sales_page_url) {
    let url: URL;
    try {
      url = new URL(product.sales_page_url);
    } catch {
      return { ok: false, reason: 'The sales page URL is invalid.' };
    }
    if (url.protocol !== 'https:' && url.hostname !== 'localhost') return { ok: false, reason: 'The sales page must use https.' };
    if (!deps.config.salesPageHosts.includes(url.hostname.toLowerCase())) {
      return { ok: false, reason: 'The sales page is not on an allowed domain (APP_BASE_URL or SALES_PAGE_HOSTS).' };
    }
  }
  return { ok: true };
}

export function trackingLinkFor(deps: Deps, affiliate: Pick<Affiliate, 'public_id'>, product: Pick<Product, 'slug'>): string {
  return buildTrackingLink(baseUrl(deps), product.slug, affiliate.public_id);
}

async function selectProduct(deps: Deps, affiliate: Affiliate, productId: string, replaceProductId?: string): Promise<AffiliateProduct> {
  if (affiliate.status !== 'active') throw forbidden('Your affiliate account is not active yet.');
  const product = await deps.repo.getProductById(productId);
  if (!product) throw notFound('Product not found.');
  const check = productIsPromotable(deps, product);
  if (!check.ok) throw new AppError(409, 'not_promotable', check.reason);
  try {
    return await deps.repo.selectProduct(affiliate.id, product.id, trackingLinkFor(deps, affiliate, product), replaceProductId ?? null);
  } catch (err) {
    if (err instanceof SelectionLimitError) {
      throw new AppError(409, 'selection_limit', `You can promote up to ${err.max} products at a time. Remove or replace one of your current products first.`);
    }
    throw err;
  }
}

export async function requireAffiliate(deps: Deps, user: AuthUser): Promise<{ profile: Profile; affiliate: Affiliate }> {
  const profile = await deps.repo.getProfileByAuthUser(user.id);
  if (!profile) throw notFound('Account not found.');
  const affiliate = await deps.repo.getAffiliateByProfile(profile.id);
  if (!affiliate) throw forbidden('You are not registered as an affiliate.');
  return { profile, affiliate };
}

/** Select (or atomically replace) a product for the signed-in affiliate. */
export async function selectProductForUser(deps: Deps, user: AuthUser, productId: string, replaceProductId?: string) {
  const { affiliate } = await requireAffiliate(deps, user);
  const enrollment = await selectProduct(deps, affiliate, productId, replaceProductId);
  await deps.repo.audit(user.id, replaceProductId ? 'affiliate.product_replaced' : 'affiliate.product_selected', 'affiliate_products', enrollment.id, { productId, replaceProductId: replaceProductId ?? null });
  return enrollment;
}

/** Stop promoting a product. Its clicks, orders and commissions are kept. */
export async function removeProductForUser(deps: Deps, user: AuthUser, productId: string) {
  const { affiliate } = await requireAffiliate(deps, user);
  const removed = await deps.repo.removeSelection(affiliate.id, productId);
  if (removed) await deps.repo.audit(user.id, 'affiliate.product_removed', 'affiliate_products', null, { productId });
  return { removed };
}
