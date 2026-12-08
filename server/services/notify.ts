// Affiliate notifications (dashboard + email), customer refund emails, and operational alerts.
// Every notification has a dedupe key, so webhook retries and reconciliation re-runs never
// notify or email twice. Email failures never fail the business operation: they raise an alert.
import { basicEmail } from '../clients/email';
import type { Deps } from '../deps';
import type { NewAlert, NotificationKind } from '../repo/types';

const base = (deps: Deps) => deps.config.appBaseUrl.replace(/\/$/, '');

/** Kinds that are part of the account lifecycle and are always emailed (not marketing). */
const ESSENTIAL: NotificationKind[] = ['welcome', 'application_received', 'approved', 'account_status'];

export interface AffiliateNotice {
  kind: NotificationKind;
  title: string;
  body: string;
  productId?: string | null;
  dedupeKey: string;
  /** Send an email as well (respecting the affiliate's preference for non-essential kinds). */
  email?: { subject: string; paragraphs: string[]; cta?: { label: string; path: string } };
}

export async function notifyAffiliate(deps: Deps, affiliateId: string, n: AffiliateNotice): Promise<boolean> {
  const created = await deps.repo.createNotification({
    affiliate_id: affiliateId, kind: n.kind, title: n.title, body: n.body, product_id: n.productId ?? null, dedupe_key: n.dedupeKey,
  });
  if (!created || !n.email) return created;

  const affiliate = await deps.repo.getAffiliateById(affiliateId);
  const profile = affiliate ? await deps.repo.getProfileById(affiliate.user_id) : null;
  if (!profile?.email) return created;
  if (profile.email_notifications === false && !ESSENTIAL.includes(n.kind)) return created;

  try {
    await deps.mailer.send({
      to: profile.email,
      ...basicEmail({
        subject: n.email.subject,
        heading: n.title,
        paragraphs: [`Hi ${profile.full_name?.split(' ')[0] || 'there'},`, ...n.email.paragraphs],
        cta: n.email.cta ? { label: n.email.cta.label, url: `${base(deps)}${n.email.cta.path}` } : undefined,
        footer: ESSENTIAL.includes(n.kind)
          ? `Nexus Luma affiliate program · ${deps.config.supportEmail}`
          : `You can turn off commission emails in your dashboard profile. Questions: ${deps.config.supportEmail}`,
      }),
    });
  } catch (err) {
    deps.logger.error('affiliate email failed', { affiliateId, kind: n.kind, err });
    await raiseAlert(deps, {
      dedupe_key: `email:affiliate:${n.kind}`,
      severity: 'warning',
      category: 'email',
      title: 'Affiliate emails are failing',
      message: `Sending a "${n.kind}" email failed: ${(err as Error).message}`,
      recommended_action: 'Check the Resend API key, sending domain verification and Resend status. The dashboard notification was still recorded.',
    });
  }
  return created;
}

export async function sendCustomerEmail(deps: Deps, to: string, kind: string, email: ReturnType<typeof basicEmail>, orderId?: string) {
  try {
    await deps.mailer.send({ to, ...email });
    return true;
  } catch (err) {
    deps.logger.error('customer email failed', { kind, orderId, err });
    await raiseAlert(deps, {
      dedupe_key: `email:customer:${kind}${orderId ? `:${orderId}` : ''}`,
      severity: kind === 'purchase' ? 'critical' : 'warning',
      category: 'email',
      title: kind === 'purchase' ? 'Purchase email not delivered' : `Customer ${kind} email failed`,
      message: `Resend rejected or failed the ${kind} email${orderId ? ` for order ${orderId}` : ''}: ${(err as Error).message}`,
      recommended_action: kind === 'purchase'
        ? 'Access was granted. Ask the customer to use "Resend my download link" on the order page, or check Resend and retry.'
        : 'Check the Resend API key and domain verification.',
      order_id: orderId ?? null,
    });
    return false;
  }
}

/**
 * Raise an operational alert and, when a critical alert is newly opened, email the admins.
 * Never throws: monitoring must not break the operation that detected the problem.
 */
export async function raiseAlert(deps: Deps, a: NewAlert): Promise<void> {
  try {
    const opened = await deps.repo.raiseAlert(a);
    if (opened && a.severity === 'critical' && deps.config.adminAlertEmails.length) {
      const email = basicEmail({
        subject: `[Nexus Luma] ${a.title}`,
        heading: a.title,
        paragraphs: [a.message, `Recommended action: ${a.recommended_action}`],
        cta: { label: 'Open System Health', url: `${base(deps)}/admin/health` },
      });
      for (const to of deps.config.adminAlertEmails) {
        await deps.mailer.send({ to, ...email }).catch((err) => deps.logger.error('admin alert email failed', { err }));
      }
    }
  } catch (err) {
    deps.logger.error('could not record alert', { key: a.dedupe_key, err });
  }
}

export async function resolveAlerts(deps: Deps, keys: string[]) {
  try {
    return await deps.repo.resolveAlerts(keys);
  } catch (err) {
    deps.logger.error('could not resolve alerts', { err });
    return 0;
  }
}
