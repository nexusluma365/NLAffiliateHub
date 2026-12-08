import { afterEach, describe, expect, it, vi } from 'vitest';
import { getRewardfulContext } from '../src/lib/rewardful';

const REFERRAL = '7f0a9b3c-1d2e-4f50-8a6b-9c0d1e2f3a4b';

afterEach(() => vi.unstubAllGlobals());

describe('Rewardful browser API', () => {
  it('reads the referral and affiliate after Rewardful signals ready', async () => {
    let ready: (() => void) | undefined;
    const state = { referral: '', affiliate: false as false | { id: string } };
    const rewardful = vi.fn((_event: 'ready', callback: () => void) => { ready = callback; });
    vi.stubGlobal('window', { rewardful, Rewardful: state });

    const result = getRewardfulContext(100);
    state.referral = REFERRAL;
    state.affiliate = { id: 'affiliate-id' };
    ready?.();

    await expect(result).resolves.toEqual({ referral: REFERRAL, affiliateId: 'affiliate-id' });
    expect(rewardful).toHaveBeenCalledWith('ready', expect.any(Function));
  });

  it('continues without a referral when the tracking script is unavailable', async () => {
    vi.stubGlobal('window', { Rewardful: { referral: '', affiliate: false } });
    await expect(getRewardfulContext()).resolves.toEqual({ referral: '', affiliateId: '' });
  });

  it('falls back to the current referral if Rewardful never calls ready', async () => {
    vi.stubGlobal('window', {
      rewardful: vi.fn(),
      Rewardful: { referral: REFERRAL, affiliate: { id: 'affiliate-id' } },
    });
    await expect(getRewardfulContext(1)).resolves.toEqual({ referral: REFERRAL, affiliateId: 'affiliate-id' });
  });
});
