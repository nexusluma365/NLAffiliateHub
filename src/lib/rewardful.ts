// Rewardful JS API (developers.rewardful.com/javascript-api/overview):
//   Rewardful.referral  -> referral UUID, '' when not referred
//   Rewardful.affiliate -> { id, name, first_name, last_name, token } or false when not referred
// The ready callback never fires if rw.js is blocked, so checkout never waits on it for long.

export interface RewardfulContext { referral: string; affiliateId: string }

interface RewardfulWindow extends Window {
  rewardful?: (event: 'ready', cb: () => void) => void;
  Rewardful?: { referral?: string; affiliate?: { id?: string; token?: string } | false };
}

export function getRewardfulContext(timeoutMs = 1500): Promise<RewardfulContext> {
  return new Promise((resolve) => {
    const read = (): RewardfulContext => {
      const browserWindow = typeof window !== 'undefined' ? window as RewardfulWindow : undefined;
      const r = browserWindow?.Rewardful;
      return { referral: r?.referral || '', affiliateId: (r?.affiliate && r.affiliate.id) || '' };
    };
    const browserWindow = typeof window !== 'undefined' ? window as RewardfulWindow : undefined;
    if (!browserWindow || typeof browserWindow.rewardful !== 'function') return resolve(read());
    const timer = setTimeout(() => resolve(read()), timeoutMs);
    browserWindow.rewardful('ready', () => {
      clearTimeout(timer);
      resolve(read());
    });
  });
}

/** Resolves the Rewardful referral UUID for this visitor ('' when not referred or script blocked). */
export async function getRewardfulReferral(timeoutMs = 1500): Promise<string> {
  return (await getRewardfulContext(timeoutMs)).referral;
}
