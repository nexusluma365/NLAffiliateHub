// Rewardful webhook body: { event: { id, type, created_at, api_version }, object: {...}, request: { id } }
// where `object` matches the REST API representation of the resource.
import type { RewardfulAffiliate, RewardfulCommission, RewardfulPayout } from '../clients/rewardful';
import type { Deps } from '../deps';
import { confirmAttribution, upsertCommission } from './commissions';
import { raiseAlert } from './notify';

export interface RewardfulWebhookBody {
  event?: { id?: string; type?: string };
  object?: Record<string, unknown>;
}

export async function processRewardfulEvent(deps: Deps, body: RewardfulWebhookBody): Promise<'processed' | 'duplicate' | 'ignored'> {
  const id = body.event?.id;
  const type = body.event?.type;
  if (!id || !type || !body.object) throw new Error('malformed rewardful webhook');

  const state = await deps.repo.beginWebhookEvent('rewardful', id, type);
  if (state === 'already_processed') return 'duplicate';

  try {
    let handled = true;
    switch (type) {
      case 'referral.converted':
        await confirmAttribution(deps, body.object as { id: string; affiliate?: { id: string } });
        break;
      case 'commission.created':
      case 'commission.updated':
      case 'commission.paid':
      case 'commission.voided':
        await upsertCommission(deps, body.object as unknown as RewardfulCommission);
        break;
      case 'payout.updated':
      case 'payout.paid':
      case 'payout.due': {
        const payout = body.object as unknown as RewardfulPayout;
        for (const c of payout.commissions ?? []) await upsertCommission(deps, c, payout);
        break;
      }
      case 'affiliate.updated': {
        const a = body.object as unknown as RewardfulAffiliate;
        const local = await deps.repo.getAffiliateByRewardfulId(a.id);
        if (local) {
          await deps.repo.updateAffiliate(local.id, {
            payout_setup_status: a.paypal_email || a.wise_email ? 'complete' : 'not_started',
            ...(a.state === 'disabled' || a.state === 'suspicious' ? { status: 'suspended' as const } : {}),
          });
        }
        break;
      }
      default:
        handled = false;
    }
    await deps.repo.finishWebhookEvent('rewardful', id, handled ? 'processed' : 'ignored');
    return handled ? 'processed' : 'ignored';
  } catch (err) {
    deps.logger.error('rewardful event failed', { id, type, err });
    await deps.repo.finishWebhookEvent('rewardful', id, 'failed', (err as Error).message).catch(() => {});
    await raiseAlert(deps, {
      dedupe_key: `webhook:rewardful:${type}`,
      severity: 'critical',
      category: 'webhook',
      title: `Rewardful webhook failing: ${type}`,
      message: `Event ${id} could not be processed: ${(err as Error).message}. Rewardful retries failed deliveries.`,
      recommended_action: 'Check the function logs. The hourly reconciliation also repairs commission data; the alert resolves once no failed events remain.',
    });
    throw err;
  }
}
