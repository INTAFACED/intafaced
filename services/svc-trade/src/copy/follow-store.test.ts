import { describe, expect, it } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client';
import { CopyError } from './errors.js';
import { MemoryCopyFollowStore, rethrowCopyFollowUnique, COPY_FOLLOW_LIVE_INDEX, type StoredSettledFeeShare } from './follow-store.js';

const FOLLOWER = '00000000-0000-4000-8000-000000000001';
const LEADER_B = '00000000-0000-4000-8000-000000000003';
const FOLLOW_A = 'aaaa1111-1111-4111-8111-111111111111';
const FOLLOW_B = 'bbbb2222-2222-4222-8222-222222222222';
const FILL = 'fill-claim-before-post';

describe('CopyFollowStore unique (follower, leader)', () => {
  it('rethrowCopyFollowUnique maps 23505 and passes other failures through', () => {
    expect(() => rethrowCopyFollowUnique(Object.assign(new Error('dup'), { code: '23505' }))).toThrow(CopyError);
    expect(() => rethrowCopyFollowUnique(Object.assign(new Error('fk'), { code: '23503' }))).toThrow(/fk/);
    expect(() =>
      rethrowCopyFollowUnique(Object.assign(new Error('dup'), { code: '23505', constraint_name: COPY_FOLLOW_LIVE_INDEX })),
    ).toThrow(CopyError);
    expect(() =>
      rethrowCopyFollowUnique(Object.assign(new Error('other key'), { code: '23505', constraint_name: 'copy_follows_pkey' })),
    ).toThrow(/other key/);
    try {
      rethrowCopyFollowUnique(Object.assign(new Error('dup'), { code: '23505' }));
    } catch (err) {
      expect(err).toMatchObject({ code: 'trade.copy_already_following' });
      expect((err as { code: string }).code).not.toBe('23505');
    }
  });
});

function share(followId: string, fillId: string, leaderId: string): StoredSettledFeeShare {
  return {
    fillId,
    followId,
    leaderId,
    followerId: FOLLOWER,
    assetId: 'USDT',
    protocolFee: parseAmount('1'),
    appliedShareBps: 5000,
    grossLeaderShare: parseAmount('0.5'),
    cappedLeaderShare: parseAmount('0.5'),
    skippedReason: null,
    settled: true,
  };
}

describe('runFeeShareSettleOnce claim-before-post', () => {
  it.each([
    new CopyError('Follower fill not found — refuse rather than invent protocolFee from notional×bps', 'trade.copy_settle_refused'),
    new CopyError('Fill does not belong to this follower — refuse fee-share', 'trade.copy_settle_refused'),
    new CopyError('Fee-share killed for this leader/follow — refuse payout', 'trade.copy_fee_share_killed'),
  ])('memory pre-post refuse unclaims so a later follow can still settle: $message', async (err) => {
    const store = new MemoryCopyFollowStore();
    await expect(
      store.runFeeShareSettleOnce(FOLLOW_A, FILL, async () => {
        throw err;
      }),
    ).rejects.toMatchObject({ code: err.code });
    expect(await store.getSettledFeeShare(FOLLOW_A, FILL)).toBeNull();

    const later = await store.runFeeShareSettleOnce(FOLLOW_B, FILL, async () => share(FOLLOW_B, FILL, LEADER_B));
    expect(later.status).toBe('claimed');
    expect(later.record.leaderId).toBe(LEADER_B);
  });
});
