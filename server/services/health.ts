// Marketplace health monitor. Runs hourly (netlify/functions/health-check-scheduled.ts) and on
// demand from Admin → System Health. Each detected problem becomes an actionable alert with a
// stable dedupe key; alerts whose condition has cleared are resolved automatically.
// Alerts never contain customer PII or payment details — only ids, product names and errors.
import type { Deps } from '../deps';
import { nowOf } from '../deps';
import type { NewAlert } from '../repo/types';
import { raiseAlert, resolveAlerts } from './notify';

/** Alert key prefixes this monitor owns (and may auto-resolve). */
const MANAGED_PREFIXES = ['webhook:', 'fulfillment:', 'payout:stuck:', 'payout:failed_recent', 'jobs:stale', 'fees:', 'product:'];
const JOB_STALE_MS = 3 * 3600_000;

export function evaluateHealth(h: Awaited<ReturnType<Deps['repo']['getHealthInputs']>>, now: Date): NewAlert[] {
  const alerts: NewAlert[] = [];

  const hooks = new Map<string, { type: string; count: number; lastError: string | null }>();
  for (const w of h.failedWebhooks) {
    const key = `webhook:${w.provider}:${w.event_type}`;
    const g = hooks.get(key) ?? { type: w.event_type, count: 0, lastError: w.last_error };
    g.count++;
    hooks.set(key, g);
  }
  for (const [key, g] of hooks) {
    alerts.push({
      dedupe_key: key, severity: 'critical', category: 'webhook',
      title: `Stripe webhook failures: ${g.type}`,
      message: `${g.count} ${g.type} event(s) failed in the last 7 days. Last error: ${g.lastError ?? 'unknown'}`,
      recommended_action: 'Fix the cause in the function logs, then use "Resend" on the event in Stripe → Developers → Webhooks (or wait for Stripe’s automatic retry).',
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

  for (const p of h.stuckPayouts) {
    alerts.push({
      dedupe_key: `payout:stuck:${p.id}`, severity: 'warning', category: 'payouts',
      title: 'Payout waiting more than 7 days',
      message: `A ${p.method} payout of ${(p.amount_cents / 100).toFixed(2)} created ${p.created_at} is still processing.`,
      recommended_action: p.method === 'manual'
        ? 'Send the payment, then record its reference in Admin → Payouts (or cancel the payout to return the balance).'
        : 'Check Stripe → Connect → Transfers for this payout.',
    });
  }
  if (h.failedPayouts.length) {
    alerts.push({
      dedupe_key: 'payout:failed_recent', severity: 'warning', category: 'payouts',
      title: `${h.failedPayouts.length} payout(s) failed in the last 7 days`,
      message: `Most recent reason: ${h.failedPayouts[0].failure_reason ?? 'unknown'}`,
      recommended_action: 'Balances were returned to the affiliates. Fix the cause (usually Stripe balance or an incomplete Connect account) and run payouts again.',
    });
  }

  if (h.ordersMissingFees > 0) {
    alerts.push({
      dedupe_key: 'fees:missing', severity: 'info', category: 'reporting',
      title: 'Stripe fees not yet recorded',
      message: `${h.ordersMissingFees} paid order(s) older than 24 hours have no Stripe fee recorded, so net revenue is overstated by those fees.`,
      recommended_action: 'The hourly job retries automatically. If this persists, check that STRIPE_SECRET_KEY can read PaymentIntents and balance transactions.',
    });
  }

  const job = h.syncStates.find((s) => s.key === 'ledger_jobs');
  const lastRun = job?.last_synced_at ? new Date(job.last_synced_at).getTime() : 0;
  if (now.getTime() - lastRun > JOB_STALE_MS) {
    alerts.push({
      dedupe_key: 'jobs:stale', severity: 'critical', category: 'scheduler',
      title: 'Commission approval job is not running',
      message: lastRun ? `The hourly commission job last succeeded at ${new Date(lastRun).toISOString()}.` : 'The hourly commission job has not run successfully yet.',
      recommended_action: 'Check that scheduled functions are enabled in Netlify (Functions → ledger-scheduled). Commissions stay pending until it runs.',
    });
  }

  for (const p of h.publishedProducts) {
    if (p.deliverables === 0) {
      alerts.push({ dedupe_key: `product:${p.id}:file`, severity: 'critical', category: 'product', title: 'Published product has no deliverable file',
        message: `"${p.name}" has no verified deliverable in R2, so buyers cannot download it.`, recommended_action: 'Upload or register the product file in Admin → Products → Edit → Files.', product_id: p.id });
    }
    if (p.license_status !== 'verified') {
      alerts.push({ dedupe_key: `product:${p.id}:license`, severity: 'warning', category: 'licensing', title: 'License documentation missing or unverified',
        message: `"${p.name}" is published but its license is ${p.license_status ?? 'missing'}.`,
        recommended_action: 'In the product’s Licensing step, mark it as owned by Nexus Luma or verify the third-party license.', product_id: p.id });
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
