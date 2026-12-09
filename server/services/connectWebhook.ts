// Stripe Connect webhook (events that happen ON affiliates' connected accounts).
// Endpoint: /api/webhooks/stripe-connect, registered in Stripe as a "Connected accounts" endpoint.
//   account.updated  → refresh whether the affiliate can receive transfers
//   payout.paid      → the affiliate's Stripe balance was deposited to their bank: mark our transferred
//                      payouts up to that point as "bank payout completed"
//   payout.failed    → alert (the affiliate must fix their bank details in their Stripe dashboard)
//   account.application.deauthorized → the account was disconnected from Nexus Luma: stop transfers
//                      (commissions stay payable; the affiliate can reconnect or switch to manual payout)
import type Stripe from 'stripe';
import type { Deps } from '../deps';
import { notifyAffiliate, raiseAlert } from './notify';

export async function processConnectEvent(deps: Deps, event: Stripe.Event): Promise<'processed' | 'duplicate' | 'ignored'> {
  const state = await deps.repo.beginWebhookEvent('stripe_connect', event.id, event.type, new Date(event.created * 1000).toISOString());
  if (state === 'already_processed') return 'duplicate';
  try {
    const affiliate = event.account ? await deps.repo.getAffiliateByConnectAccount(event.account) : null;
    let handled = Boolean(affiliate);
    if (affiliate) {
      switch (event.type) {
        case 'account.updated': {
          const a = event.data.object as Stripe.Account;
          const ready = Boolean(a.payouts_enabled) && a.capabilities?.transfers === 'active';
          if (ready !== affiliate.stripe_payouts_enabled) await deps.repo.updateAffiliate(affiliate.id, { stripe_payouts_enabled: ready });
          break;
        }
        case 'account.application.deauthorized': {
          await deps.repo.updateAffiliate(affiliate.id, { stripe_payouts_enabled: false, stripe_connect_account_id: null });
          await deps.repo.audit(null, 'affiliate.connect_deauthorized', 'affiliates', affiliate.id, { accountId: event.account });
          await raiseAlert(deps, {
            dedupe_key: `connect:deauthorized:${affiliate.id}`, severity: 'warning', category: 'payouts',
            title: 'An affiliate disconnected their Stripe account',
            message: `${affiliate.public_id}'s Stripe account was disconnected. Their earned commissions stay in the ledger and are not transferred until they reconnect.`,
            recommended_action: 'Ask the affiliate to set up Stripe payouts again, or to switch to PayPal / manual payout.',
          });
          await notifyAffiliate(deps, affiliate.id, {
            kind: 'payout_failed', title: 'Stripe payouts disconnected',
            body: 'Your Stripe account is no longer connected. Your earnings are safe; set up payouts again from Dashboard → Payouts.',
            dedupeKey: `deauthorized:${event.id}`,
          }).catch(() => {});
          break;
        }
        case 'payout.paid': {
          const p = event.data.object as Stripe.Payout;
          const at = new Date((p.arrival_date ?? event.created) * 1000).toISOString();
          const n = await deps.repo.markBankPayout(affiliate.id, p.id, at, new Date(p.created * 1000).toISOString());
          if (n > 0) {
            await notifyAffiliate(deps, affiliate.id, {
              kind: 'payout_sent', title: 'Deposited to your bank',
              body: 'Stripe reports your affiliate earnings were deposited to your bank account.',
              dedupeKey: `bank:${p.id}`,
            }).catch(() => {});
          }
          break;
        }
        case 'payout.failed': {
          const p = event.data.object as Stripe.Payout;
          await raiseAlert(deps, {
            dedupe_key: `payout:bank_failed:${affiliate.id}`, severity: 'warning', category: 'payouts',
            title: 'An affiliate bank deposit failed',
            message: `Stripe could not deposit ${affiliate.public_id}'s balance to their bank (${p.failure_code ?? 'unknown reason'}).`,
            recommended_action: 'The affiliate must update their bank details in their Stripe Express dashboard (Dashboard → Payouts → Open my Stripe dashboard).',
          });
          await notifyAffiliate(deps, affiliate.id, {
            kind: 'payout_failed', title: 'Bank deposit failed',
            body: 'Stripe could not deposit your earnings to your bank. Update your bank details from Dashboard → Payouts → Open my Stripe dashboard.',
            dedupeKey: `bank-failed:${p.id}`,
          }).catch(() => {});
          break;
        }
        default:
          handled = false;
      }
    }
    await deps.repo.finishWebhookEvent('stripe_connect', event.id, handled ? 'processed' : 'ignored');
    return handled ? 'processed' : 'ignored';
  } catch (err) {
    await deps.repo.finishWebhookEvent('stripe_connect', event.id, 'failed', (err as Error).message).catch(() => {});
    throw err;
  }
}
