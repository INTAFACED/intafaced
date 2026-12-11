import { CopyService } from '../controls/test-admission.js';
import type { Principal } from '@intafaced/auth';
import { parseAmount } from '@intafaced/ledger-client';
import { describe, expect, it } from 'vitest';
import type { PlaceFollowerOrderPort } from './auto-mirror-place.js';

import { MemoryCopyFollowStore } from './follow-store.js';
import type { FlattenCopyPositionPort } from './copy-flatten.js';
import { GateOpenLedger, OPEN_FOLLOW_GATE } from './test/follow-gate.fixture.js';
import type { StepUpCheck } from '@intafaced/contracts';

const approveStepUp: StepUpCheck = { require: async () => ({ stepUpEventId: 'appr-test', consumedAt: null, replayed: false }) };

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

function wiredCopy(opts: { flatten?: FlattenCopyPositionPort; place?: PlaceFollowerOrderPort } = {}) {
  return new CopyService(new GateOpenLedger(), {
    stepUp: approveStepUp,
    ...OPEN_FOLLOW_GATE,
    store: new MemoryCopyFollowStore(),
    feeShareLaw: publishedFee,
    jurisdictionLaw: publishedJur,
    placeMirrorEnabled: true,
    inspectMarket: async () => ({ paper: false }),
    placeFollowerOrder: opts.place ?? (async () => ({ orderId: 'ord-unused' })),
    flattenCopyPosition: opts.flatten,
    lookupLeaderFill: async (fillId) => ({
      fillId,
      userId: LEADER,
      marketId: 'BTC-USDT',
      side: 'buy',
      qty: parseAmount('0.01'),
      notional: parseAmount('50'),
    }),
  });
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

describe('trade.copy flatten (PTX-M26-R05)', () => {



  it('pause/stop/detach source never calls flattenFollowerCopyPosition', async () => {
    const flattened: string[] = [];
    const fresh = () =>
      wiredCopy({
        flatten: async (_p, input) => {
          flattened.push(input.followId);
          return { orderIds: ['ord-flat'] };
        },
      });
    for (const control of [
      async (copy: CopyService, followId: string) => {
        await copy.pause(principal(), { followId });
        await copy.resume(principal(), { followId });
      },
      (copy: CopyService, followId: string) => copy.stop(principal(), { followId }),
      (copy: CopyService, followId: string) => copy.stop(principal(), { followId, closeOnly: true }),
      (copy: CopyService, followId: string) => copy.detach(principal(), { followId }),
    ]) {
      const copy = fresh();
      await control(copy, (await openFollow(copy)).followId);
    }
    expect(flattened).toEqual([]);
    const copy = fresh();
    const chosen = await openFollow(copy);
    await copy.flatten(principal(), { followId: chosen.followId, requestId: 'flatten-only', stepUpApprovalId: 'appr-test' });
    expect(flattened).toEqual([chosen.followId]);
  });


});
