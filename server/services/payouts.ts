// Affiliate payouts. Commission accounting (the ledger) is separate from moving money:
// a payout settles a set of payable ledger entries and is then either
//   - stripe_connect: sent immediately as a Stripe Transfer to the affiliate's Connect Express
//     account (idempotency key per payout). Stripe then pays the affiliate's bank on the account's
//     payout schedule; arrival time is Stripe's, not instant.
//   - manual: left "processing" until an admin records the external payment (e.g. PayPal or bank
//     transfer reference). Nothing is marked paid without a reference.
// A failed or cancelled payout releases its entries back to the affiliate's balance.
// Stripe Checkout does NOT split funds: all sale proceeds land in the Nexus Luma Stripe balance and
// transfers are paid from that balance.
import { payoutSettingsSchema } from '../../shared/schemas';
import { formatMoney } from '../../shared/money';
import type { Deps } from '../deps';
import { baseUrl } from '../deps';
import { AppError, badRequest, notFound } from '../errors';
import type { Affiliate, Payout } from '../repo/types';
import type { AuthUser } from './affiliates';
import { requireAffiliate } from './affiliates';
import { notifyAffiliate, raiseAlert, resolveAlerts } from './notify';

export type PayoutRunResult =
  | { affiliateId: string; publicId: string; outcome: 'paid'; payoutId: string; amountCents: number; transferId: string }
  | { affiliateId: string; publicId: string; outcome: 'awaiting_manual_payment'; payoutId: string; amountCents: number; payoutEmail: string }
  | { affiliateId: string; publicId: string; outcome: 'failed'; payoutId: string; amountCents: number; reason: string }
  | { affiliateId: string; publicId: string; outcome: 'skipped'; reason: string; amountCents: number };

function payoutMethodFor(deps: Deps, a: Affiliate): { method: 'stripe_connect' | 'manual' } | { skip: string } {
  if (a.status !== 'active') return { skip: `Affiliate is ${a.status}.` };
  if (a.payout_method === 'stripe_connect') {
    if (!deps.config.connectEnabled) return { skip: 'Stripe Connect payouts are disabled (STRIPE_CONNECT_ENABLED).' };
    if (!a.stripe_connect_account_id) return { skip: 'Affiliate has not started Stripe payout setup.' };
    return { method: 'stripe_connect' };
  }
  if (a.payout_method === 'manual') {
    if (!a.payout_email) return { skip: 'No payout email on file.' };
    return { method: 'manual' };
  }
  return { skip: 'Affiliate has not chosen a payout method.' };
}

/** Creates payouts for every affiliate (or one) whose payable balance meets the minimum. */
export async function runPayouts(deps: Deps, actorAuthId: string | null, opts: { affiliateId?: string; connectOnly?: boolean } = {}): Promise<PayoutRunResult[]> {
  const settings = await deps.repo.getSettings();
  // Transfers are paid from the platform's AVAILABLE Stripe balance; check it before sending anything.
  const balance: { cents: number | null } = { cents: null };
  const availableFor = async (currency: string): Promise<number> => {
    if (balance.cents === null) {
      try {
        balance.cents = (await deps.stripe.getBalance()).available.filter((b) => b.currency === currency).reduce((a, b) => a + b.amount, 0);
      } catch (err) {
        deps.logger.warn('stripe balance unavailable', { err });
        balance.cents = 0;
      }
    }
    return balance.cents;
  };
  const balances = (await deps.repo.listPayableBalances())
    .filter((b) => !opts.affiliateId || b.affiliate_id === opts.affiliateId)
    .filter((b) => b.available_cents > 0);
  const results: PayoutRunResult[] = [];

  for (const b of balances) {
    const affiliate = await deps.repo.getAffiliateById(b.affiliate_id);
    if (!affiliate) continue;
    const base = { affiliateId: affiliate.id, publicId: affiliate.public_id, amountCents: b.available_cents };
    if (b.available_cents < settings.payout_minimum_cents) {
      results.push({ ...base, outcome: 'skipped', reason: `Below the ${formatMoney(settings.payout_minimum_cents, b.currency)} payout minimum.` });
      continue;
    }
    const m = payoutMethodFor(deps, affiliate);
    if ('skip' in m) {
      if (!opts.connectOnly) results.push({ ...base, outcome: 'skipped', reason: m.skip });
      continue;
    }
    if (opts.connectOnly && m.method !== 'stripe_connect') continue;
    if (m.method === 'stripe_connect' && (await availableFor(b.currency)) < b.available_cents) {
      results.push({ ...base, outcome: 'skipped', reason: 'Insufficient available Stripe balance; retried on the next run once funds settle.' });
      continue;
    }
    if (m.method === 'stripe_connect') {
      try {
        const status = await deps.stripe.getAccountStatus(affiliate.stripe_connect_account_id!);
        const ready = status.payoutsEnabled && status.transfersActive;
        if (ready !== affiliate.stripe_payouts_enabled) await deps.repo.updateAffiliate(affiliate.id, { stripe_payouts_enabled: ready });
        if (!ready) {
          results.push({ ...base, outcome: 'skipped', reason: 'Affiliate has not finished Stripe payout onboarding.' });
          continue;
        }
      } catch (err) {
        results.push({ ...base, outcome: 'skipped', reason: `Could not verify the Stripe account: ${(err as Error).message}` });
        continue;
      }
    }

    const payout = await deps.repo.createPayout(affiliate.id, m.method, b.currency, settings.payout_minimum_cents, actorAuthId);
    if (!payout) {
      results.push({ ...base, outcome: 'skipped', reason: 'A payout is already in progress, or nothing is payable.' });
      continue;
    }
    await deps.repo.audit(actorAuthId, 'payout.created', 'payouts', payout.id, { affiliateId: affiliate.id, amountCents: payout.amount_cents, method: m.method });

    if (m.method === 'manual') {
      results.push({ ...base, amountCents: payout.amount_cents, outcome: 'awaiting_manual_payment', payoutId: payout.id, payoutEmail: affiliate.payout_email! });
      continue;
    }
    const r = await sendConnectTransfer(deps, affiliate, payout);
    if (r.outcome === 'paid' && balance.cents !== null) balance.cents -= payout.amount_cents;
    results.push(r);
  }
  return results;
}

async function sendConnectTransfer(deps: Deps, affiliate: Affiliate, payout: Payout): Promise<PayoutRunResult> {
  const base = { affiliateId: affiliate.id, publicId: affiliate.public_id, amountCents: payout.amount_cents, payoutId: payout.id };
  try {
    const transfer = await deps.stripe.createTransfer(
      { amountCents: payout.amount_cents, currency: payout.currency, destination: affiliate.stripe_connect_account_id!, payoutId: payout.id, affiliateId: affiliate.id },
      `payout:${payout.id}`,
    );
    await deps.repo.completePayout(payout.id, transfer.id, null);
    await notifyPaid(deps, affiliate.id, payout, 'Sent to your Stripe account. Stripe deposits it to your bank on your payout schedule.');
    await resolveAlerts(deps, [`payout:failed:${affiliate.id}`]);
    return { ...base, outcome: 'paid', transferId: transfer.id };
  } catch (err) {
    const reason = (err as Error).message.slice(0, 300);
    await deps.repo.failPayout(payout.id, reason);
    deps.logger.error('payout transfer failed', { payoutId: payout.id, err });
    await raiseAlert(deps, {
      dedupe_key: `payout:failed:${affiliate.id}`, severity: 'critical', category: 'payouts',
      title: 'Affiliate payout failed',
      message: `Transfer of ${formatMoney(payout.amount_cents, payout.currency)} to ${affiliate.public_id} failed: ${reason}`,
      recommended_action: 'Check your Stripe available balance and the affiliate’s Connect account, then run the payout again. The balance was returned to the affiliate.',
    });
    await notifyAffiliate(deps, affiliate.id, {
      kind: 'payout_failed', title: 'Payout delayed',
      body: `Your ${formatMoney(payout.amount_cents, payout.currency)} payout could not be sent yet. The balance stays in your account and will be retried.`,
      dedupeKey: `payout:${payout.id}:failed`,
    }).catch(() => {});
    return { ...base, outcome: 'failed', reason };
  }
}

async function notifyPaid(deps: Deps, affiliateId: string, payout: Payout, how: string) {
  const money = formatMoney(payout.amount_cents, payout.currency);
  await notifyAffiliate(deps, affiliateId, {
    kind: 'payout_sent', title: `Payout sent: ${money}`, body: how,
    dedupeKey: `payout:${payout.id}:paid`,
    email: { subject: `Your ${money} payout has been sent`, paragraphs: [`We sent your affiliate payout of ${money}.`, how], cta: { label: 'View payout history', path: '/dashboard/earnings' } },
  }).catch((err) => deps.logger.warn('payout notice failed', { err }));
}

/** Admin records that a manual payout was paid outside Stripe (reference required). */
export async function markPayoutPaid(deps: Deps, actorAuthId: string, payoutId: string, reference: string) {
  const ref = reference.trim();
  if (ref.length < 3 || ref.length > 200) throw badRequest('Enter the payment reference (e.g. the PayPal transaction ID).');
  const payout = await deps.repo.getPayout(payoutId);
  if (!payout) throw notFound('Payout not found.');
  if (payout.method !== 'manual') throw new AppError(409, 'not_manual', 'Stripe Connect payouts are settled automatically.');
  if (!(await deps.repo.completePayout(payoutId, null, ref))) throw new AppError(409, 'not_processing', 'This payout is no longer processing.');
  await deps.repo.audit(actorAuthId, 'payout.marked_paid', 'payouts', payoutId, { reference: ref });
  await notifyPaid(deps, payout.affiliate_id, payout, `Paid to your payout account. Reference: ${ref}.`);
  return { ok: true };
}

/** Cancels a processing payout without a Stripe transfer and returns its balance to the affiliate. */
export async function cancelPayout(deps: Deps, actorAuthId: string, payoutId: string, reason: string) {
  const payout = await deps.repo.getPayout(payoutId);
  if (!payout) throw notFound('Payout not found.');
  if (payout.stripe_transfer_id) throw new AppError(409, 'transfer_sent', 'This payout was already transferred through Stripe and cannot be cancelled here.');
  if (!(await deps.repo.failPayout(payoutId, reason.slice(0, 300) || 'Cancelled by admin', true))) throw new AppError(409, 'not_processing', 'This payout is no longer processing.');
  await deps.repo.audit(actorAuthId, 'payout.canceled', 'payouts', payoutId, { reason });
  return { ok: true };
}

// ------------------------------------------------------------------ affiliate payout settings

export async function savePayoutSettings(deps: Deps, user: AuthUser, raw: unknown) {
  const parsed = payoutSettingsSchema.safeParse(raw);
  if (!parsed.success) throw badRequest(parsed.error.issues[0]?.message ?? 'Invalid payout settings.');
  const { affiliate } = await requireAffiliate(deps, user);
  if (parsed.data.method === 'manual') {
    await deps.repo.updateAffiliate(affiliate.id, { payout_method: 'manual', payout_email: parsed.data.payoutEmail });
    await deps.repo.audit(user.id, 'affiliate.payout_method', 'affiliates', affiliate.id, { method: 'manual' });
    return { method: 'manual' as const };
  }
  return { method: 'stripe_connect' as const, url: await startConnectOnboarding(deps, user, parsed.data.country) };
}

/**
 * Creates (once) the affiliate's connected account and returns a one-time Stripe-hosted onboarding URL.
 * Affiliates in another country than the platform are signed to the recipient service agreement
 * (transfers only), which Stripe requires for cross-border payouts.
 */
export async function startConnectOnboarding(deps: Deps, user: AuthUser, country?: string): Promise<string> {
  if (!deps.config.connectEnabled) throw new AppError(409, 'connect_disabled', 'Stripe payouts are not enabled yet. Choose PayPal / manual payout instead.');
  const { profile, affiliate } = await requireAffiliate(deps, user);
  if (affiliate.status !== 'active') throw new AppError(409, 'not_active', 'Your affiliate account must be active to set up payouts.');
  let accountId = affiliate.stripe_connect_account_id;
  if (!accountId) {
    const platformCountry = deps.config.connectCountry.toUpperCase();
    const accountCountry = (country ?? platformCountry).toUpperCase();
    const recipient = accountCountry !== platformCountry;
    try {
      accountId = (await deps.stripe.createConnectAccount({ email: profile.email, country: accountCountry, affiliateId: affiliate.id, recipient })).id;
    } catch (err) {
      const e = err as { type?: string; message?: string };
      if (e.type === 'StripeInvalidRequestError') throw badRequest(`Stripe cannot set up payouts for that country: ${e.message ?? 'unsupported country'}. Choose PayPal / manual payout instead.`);
      throw err;
    }
    await deps.repo.audit(user.id, 'affiliate.connect_account_created', 'affiliates', affiliate.id, { accountId, country: accountCountry, serviceAgreement: recipient ? 'recipient' : 'full' });
  }
  await deps.repo.updateAffiliate(affiliate.id, { stripe_connect_account_id: accountId, payout_method: 'stripe_connect' });
  const base = baseUrl(deps);
  return deps.stripe.createAccountLink(accountId, `${base}/dashboard/settings?connect=refresh`, `${base}/dashboard/settings?connect=return`);
}

/** Re-reads the Connect account from Stripe (after onboarding returns, or on demand). */
export async function refreshConnectStatus(deps: Deps, user: AuthUser) {
  const { affiliate } = await requireAffiliate(deps, user);
  if (!affiliate.stripe_connect_account_id) return { connected: false, payoutsEnabled: false, detailsSubmitted: false };
  const s = await deps.stripe.getAccountStatus(affiliate.stripe_connect_account_id);
  const ready = s.payoutsEnabled && s.transfersActive;
  if (ready !== affiliate.stripe_payouts_enabled) await deps.repo.updateAffiliate(affiliate.id, { stripe_payouts_enabled: ready });
  return { connected: true, payoutsEnabled: ready, detailsSubmitted: s.detailsSubmitted, currentlyDue: s.currentlyDue ?? 0, disabledReason: s.disabledReason ?? null };
}

export async function connectDashboardLink(deps: Deps, user: AuthUser) {
  const { affiliate } = await requireAffiliate(deps, user);
  if (!affiliate.stripe_connect_account_id) throw new AppError(409, 'not_connected', 'Set up Stripe payouts first.');
  return deps.stripe.createDashboardLink(affiliate.stripe_connect_account_id);
}

/** Hourly: send Stripe Connect transfers for payable balances when automatic payouts are on. */
export async function runAutomaticPayouts(deps: Deps): Promise<PayoutRunResult[]> {
  if (!deps.config.connectEnabled) return [];
  const settings = await deps.repo.getSettings();
  if (!settings.auto_payouts) return [];
  const results = await runPayouts(deps, null, { connectOnly: true });
  if (results.length) deps.logger.info('automatic payouts', { results: results.map((r) => ({ a: r.publicId, outcome: r.outcome, cents: r.amountCents })) });
  return results;
}
