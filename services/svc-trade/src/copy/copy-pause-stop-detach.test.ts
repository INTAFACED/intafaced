import { CopyService } from '../controls/test-admission.js';
/**
 * PTX-M26-R05 — follower pause / stop / detach.
 *
 * Pause stops new mirrors immediately. None of these doors invent a flatten.
 * Missing follow id refuses. Leader cannot force-resume.
 */
import type { Principal } from '@intafaced/auth';
import { parseAmount } from '@intafaced/ledger-client';
import type { LookupLeaderFillPort } from './copy-service.js';
import { describe, expect, it } from 'vitest';
import type { PlaceFollowerOrderPort } from './auto-mirror-place.js';

import { MemoryCopyFollowStore } from './follow-store.js';
import { GateOpenLedger, OPEN_FOLLOW_GATE } from './test/follow-gate.fixture.js';

const FOLLOWER = '11111111-1111-4111-8111-111111111111';
const LEADER = '22222222-2222-4222-8222-222222222222';
const SESSION = '33333333-3333-4333-8333-333333333333';
const futureExpiry = '2099-12-01T00:00:00.000Z';

function principal(userId = FOLLOWER): Principal {
  return {
    sub: userId,
    userId,
    sid: SESSION,
    scopes: ['trade:read', 'trade:write'],
    tier: 'basic',
    mfa: false,
    expiresAt: new Date(Date.now() + 60_000),
  } as Principal;
}

const publishedFee = {
  published: true as const,
  leaderShareBps: 5_000,
  earningsCapPerFollower: '100',
  decayRoundTrips: 100,
  decayShareBps: 1_000,
};

const publishedJur = { published: true as const, allowedRegions: ['SG'] };

function anyLeaderFill(): LookupLeaderFillPort {
  return async (fillId) => ({
    fillId,
    userId: LEADER,
    marketId: 'BTC-USDT',
    side: 'buy',
    qty: parseAmount('0.01'),
    notional: parseAmount('50'),
  });
}

function wiredCopy(placeFollowerOrder: PlaceFollowerOrderPort, store: MemoryCopyFollowStore = new MemoryCopyFollowStore()) {
  return new CopyService(new GateOpenLedger(), {
    ...OPEN_FOLLOW_GATE,
    feeShareLaw: publishedFee,
    jurisdictionLaw: publishedJur,
    placeMirrorEnabled: true,
    inspectMarket: async () => ({ paper: false }),
    placeFollowerOrder,
    store,
    lookupLeaderFill: anyLeaderFill(),
  });
}

/** Counts saves, so a refused control can be shown to save nothing. */
class CountingStore extends MemoryCopyFollowStore {
  saves = 0;
  override async saveFollow(...args: Parameters<MemoryCopyFollowStore['saveFollow']>): Promise<void> {
    this.saves += 1;
    return super.saveFollow(...args);
  }
}

async function openFollow(copy: CopyService) {
  return copy.follow(principal(), {
    leaderId: LEADER,
    region: 'SG',
    permittedMarkets: ['BTC-USDT'],
    maxNotionalPerOrder: '100',
    maxAggregateExposure: '1000',
    expiresAt: futureExpiry,
  });
}

describe('trade.copy pause/stop/detach (PTX-M26-R05)', () => {
  it('leaving twice is refused by its typed code; the follow is not saved again and reads back unchanged', async () => {
    const store = new CountingStore();
    const copy = wiredCopy(async () => ({ orderId: 'unused' }), store);
    const follow = await openFollow(copy);
    await copy.detach(principal(), { followId: follow.followId });
    const left = await store.getFollow(follow.followId);
    const saves = store.saves;

    await expect(copy.detach(principal(), { followId: follow.followId })).rejects.toMatchObject({ code: 'trade.copy_detached' });
    expect(store.saves).toBe(saves);
    expect(await store.getFollow(follow.followId)).toEqual(left);
  });

  it('pause, resume, stop and close-only on a follow the follower has left refuse as trade.copy_detached; nothing is saved', async () => {
    const store = new CountingStore();
    const copy = wiredCopy(async () => ({ orderId: 'unused' }), store);
    const follow = await openFollow(copy);
    await copy.detach(principal(), { followId: follow.followId });
    const left = await store.getFollow(follow.followId);
    const saves = store.saves;
    const ref = { followId: follow.followId };

    await expect(copy.pause(principal(), ref)).rejects.toMatchObject({ code: 'trade.copy_detached' });
    await expect(copy.resume(principal(), ref)).rejects.toMatchObject({ code: 'trade.copy_detached' });
    await expect(copy.stop(principal(), ref)).rejects.toMatchObject({ code: 'trade.copy_detached' });
    await expect(copy.stop(principal(), { ...ref, closeOnly: true })).rejects.toMatchObject({ code: 'trade.copy_detached' });
    expect(store.saves).toBe(saves);
    expect(await store.getFollow(follow.followId)).toEqual(left);
  });
});
