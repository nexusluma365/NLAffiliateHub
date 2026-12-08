// Rewardful JS API (developers.rewardful.com/javascript-api/overview):
//   Rewardful.referral  -> referral UUID, '' when not referred
//   Rewardful.affiliate -> { id, name, first_name, last_name, token } or false when not referred
// The ready callback never fires if rw.js is blocked, so checkout never waits on it for long.

export interface RewardfulContext { referral: string; affiliateId: string }

export function getRewardfulContext(timeoutMs = 1500): Promise<RewardfulContext> {
  return new Promise((resolve) => {
    const read = (): RewardfulContext => {
      const r = typeof window !== 'undefined' ? window.Rewardful : undefined;
      return { referral: r?.referral || '', affiliateId: (r?.affiliate && r.affiliate.id) || '' };
    };
    if (typeof window === 'undefined' || typeof window.rewardful !== 'function') return resolve(read());
    const timer = setTimeout(() => resolve(read()), timeoutMs);
    window.rewardful('ready', () => {
      clearTimeout(timer);
      resolve(read());
    });
  });
}

/** Resolves the Rewardful referral UUID for this visitor ('' when not referred or script blocked). */
export async function getRewardfulReferral(timeoutMs = 1500): Promise<string> {
  return (await getRewardfulContext(timeoutMs)).referral;
}
