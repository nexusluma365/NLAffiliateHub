// Marketplace health monitor. Runs hourly (netlify/functions/health-check-scheduled.ts) and on
// demand from Admin → System Health. Each detected problem becomes an actionable alert with a
// stable dedupe key; alerts whose condition has cleared are resolved automatically.
// Alerts never contain customer PII or payment details — only ids, product names and errors.
import type { Deps } from '../deps';
import { nowOf } from '../deps';
import type { NewAlert } from '../repo/types';
import { raiseAlert, resolveAlerts } from './notify';

/** Alert key prefixes this monitor owns (and may auto-resolve). */
const MANAGED_PREFIXES = ['webhook:', 'attribution:', 'fulfillment:', 'commission:', 'sync:stale', 'product:'];
const SYNC_STALE_MS = 3 * 3600_000;

export function evaluateHealth(h: Awaited<ReturnType<Deps['repo']['getHealthInputs']>>, now: Date): NewAlert[] {
  const alerts: NewAlert[] = [];

  const hooks = new Map<string, { provider: string; type: string; count: number; lastError: string | null }>();
  for (const w of h.failedWebhooks) {
    const key = `webhook:${w.provider}:${w.event_type}`;
    const g = hooks.get(key) ?? { provider: w.provider, type: w.event_type, count: 0, lastError: w.last_error };
    g.count++;
    hooks.set(key, g);
  }
  for (const [key, g] of hooks) {
    alerts.push({
      dedupe_key: key, severity: 'critical', category: 'webhook',
      title: `${g.provider === 'stripe' ? 'Stripe' : 'Rewardful'} webhook failures: ${g.type}`,
      message: `${g.count} ${g.type} event(s) failed in the last 7 days. Last error: ${g.lastError ?? 'unknown'}`,
      recommended_action: g.provider === 'stripe'
        ? 'Fix the cause in the function logs, then use "Resend" on the event in Stripe → Developers → Webhooks (or wait for Stripe’s automatic retry).'
        : 'Fix the cause in the function logs. The hourly reconciliation repairs commission data even if Rewardful stops retrying.',
    });
  }

  for (const a of h.staleAttributions) {
    alerts.push({
      dedupe_key: `attribution:${a.order_id}`, severity: 'warning', category: 'attribution',
      title: a.attribution_status === 'unmatched' ? 'Referral matched no local affiliate' : 'Affiliate attribution not confirmed',
      message: a.attribution_status === 'unmatched'
        ? `Rewardful reported the referral for order ${a.order_id}, but its affiliate is not linked to a Nexus Luma account.`
        : `Order ${a.order_id} carried a Rewardful referral more than 24 hours ago, but Rewardful has not confirmed the conversion.`,
      recommended_action: a.attribution_status === 'unmatched'
        ? 'Check Admin → Affiliates for an account whose Rewardful id is missing, or whether the affiliate was created directly in Rewardful.'
        : 'Confirm Rewardful is connected to the same Stripe account and that the referral appears in Rewardful → Referrals. Then run a sync.',
      product_id: a.product_id, order_id: a.order_id,
    });
  }

  for (const o of h.paidUnfulfilled) {
    alerts.push({
      dedupe_key: `fulfillment:${o.id}`, severity: 'critical', category: 'fulfillment',
      title: 'Paid order not fulfilled',
      message: `Order ${o.id} is paid but fulfillment is "${o.fulfillment_status}".`,
      recommended_action: 'Resend the checkout.session.completed event from Stripe → Developers → Webhooks, or check the product’s deliverable files.',
      product_id: o.product_id, order_id: o.id,
    });
  }

  for (const c of h.unmatchedCommissions) {
    alerts.push({
      dedupe_key: `commission:${c.provider_commission_id}`, severity: 'warning', category: 'reconciliation',
      title: 'Unreconciled commission',
      message: `Rewardful commission ${c.provider_commission_id} (${c.status}) is not linked to ${!c.affiliate_id ? 'a local affiliate' : 'a local order'}.`,
      recommended_action: !c.affiliate_id
        ? 'Link the Rewardful affiliate to a Nexus Luma account, or confirm it belongs to another program on the same Rewardful account.'
        : 'The sale may have come from a checkout outside this site (e.g. an external sales page). Verify it in Stripe.',
      product_id: c.product_id, order_id: c.order_id,
    });
  }

  const sync = h.syncStates.find((s) => s.key === 'rewardful_commissions');
  const lastSync = sync?.last_synced_at ? new Date(sync.last_synced_at).getTime() : 0;
  if (now.getTime() - lastSync > SYNC_STALE_MS) {
    alerts.push({
      dedupe_key: 'sync:stale', severity: 'critical', category: 'scheduler',
      title: 'Commission reconciliation is not running',
      message: lastSync ? `The last successful Rewardful sync was ${new Date(lastSync).toISOString()}.` : 'No successful Rewardful sync has been recorded yet.',
      recommended_action: 'Check that scheduled functions are enabled in Netlify (Functions → rewardful-sync-scheduled) and run "Sync now" in Admin → Commissions.',
    });
  }

  for (const p of h.publishedProducts) {
    if (!p.sales_page_url) {
      alerts.push({ dedupe_key: `product:${p.id}:sales_page`, severity: 'critical', category: 'product', title: 'Published product has no sales page',
        message: `"${p.name}" is published without a sales page URL.`, recommended_action: 'Unpublish the product, assign a sales page, and publish again.', product_id: p.id });
    }
    if (p.deliverables === 0) {
      alerts.push({ dedupe_key: `product:${p.id}:file`, severity: 'critical', category: 'product', title: 'Published product has no deliverable file',
        message: `"${p.name}" has no verified deliverable in R2, so buyers cannot download it.`, recommended_action: 'Upload or register the product file in Admin → Products → Edit → Files.', product_id: p.id });
    }
    if (p.license_status !== 'verified' || !p.license_document_key) {
      alerts.push({ dedupe_key: `product:${p.id}:license`, severity: 'warning', category: 'licensing', title: 'License documentation missing or unverified',
        message: `"${p.name}" is published but its license is ${p.license_status ?? 'missing'}${p.license_document_key ? '' : ' and has no document on file'}.`,
        recommended_action: 'Upload the license document and mark the license verified in the product’s Licensing step.', product_id: p.id });
    }
  }
  return alerts;
}

export async function runHealthCheck(deps: Deps): Promise<{ open: number; resolved: number }> {
  const now = nowOf(deps);
  try {
    const alerts = evaluateHealth(await deps.repo.getHealthInputs(now), now);
    for (const a of alerts) await raiseAlert(deps, a);

    const current = new Set(alerts.map((a) => a.dedupe_key));
    const stale: string[] = [];
    for (const prefix of MANAGED_PREFIXES) {
      for (const key of await deps.repo.listOpenAlertKeys(prefix)) if (!current.has(key)) stale.push(key);
    }
    const resolved = await resolveAlerts(deps, stale);
    await deps.repo.setSyncState('health_check', 'ok');
    return { open: alerts.length, resolved };
  } catch (err) {
    deps.logger.error('health check failed', { err });
    await deps.repo.setSyncState('health_check', 'error', (err as Error).message).catch(() => {});
    throw err;
  }
}
