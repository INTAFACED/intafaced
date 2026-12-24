import { describe, expect, it } from 'vitest';
import { MemoryLedger, parseAmount } from '@intafaced/ledger-client';
import { CopyService } from '../controls/test-admission.js';
import { principalFor } from '../spot/testing.js';
import { NO_PAUSES, type PauseSnapshot } from './platform-pauses.js';

const ALICE = '11111111-1111-4111-8111-111111111111';
const LEADER = '22222222-2222-4222-8222-222222222222';
const alice = principalFor(ALICE, ['trade:read', 'trade:write']);

const paused = (over: Partial<PauseSnapshot>): PauseSnapshot => ({ ...NO_PAUSES, ...over });
const leadPaused = paused({ leaderUserIds: new Set([LEADER]) });

describe('a platform pause stops the orders it names', () => {
  // Catches: a stored pause of a lead that the mirror door no longer reads; platform-pauses.pg.test.ts proves only that it is stored.
  it('places no mirror of a paused lead, and places it once the pause is lifted', async () => {
    let pauses = leadPaused;
    const placed: string[] = [];
    const copy = new CopyService(new MemoryLedger(), {
      feeShareLaw: { published: true, leaderShareBps: 5_000, earningsCapPerFollower: '100', decayRoundTrips: 100, decayShareBps: 1_000 },
      jurisdictionLaw: { published: true, allowedRegions: ['SG'] },
      placeMirrorEnabled: true,
      platformPauses: async () => pauses,
      inspectMarket: async () => ({ paper: false }),
      placeFollowerOrder: async (_who, input) => {
        placed.push(input.clientOrderId);
        return { orderId: 'ord-1' };
      },
      lookupLeaderFill: async (fillId) => ({
        fillId,
        userId: LEADER,
        marketId: 'BTC-USDT',
        side: 'buy',
        qty: parseAmount('0.01'),
        notional: parseAmount('50'),
      }),
    });
    const { followId } = await copy.follow(alice, {
      leaderId: LEADER,
      region: 'SG',
      permittedMarkets: ['BTC-USDT'],
      maxNotionalPerOrder: '100',
      maxAggregateExposure: '1000',
      expiresAt: '2099-12-01T00:00:00.000Z',
    });
    await copy.planMirrorForFollow(alice, {
      followId,
      fillId: 'fill-1',
      marketId: 'BTC-USDT',
      side: 'buy',
      qty: '0.01',
      notional: '50',
    });
    await copy.grantSessionKey(alice, { followId });
    const place = () => copy.placeMirrorForFollow(alice, { followId, fillId: 'fill-1', leaderPaper: false });
    await expect(place()).rejects.toMatchObject({ code: 'trade.copy_paused_by_platform' });
    expect(placed).toEqual([]);
    pauses = NO_PAUSES;
    expect((await place()).orderId).toBe('ord-1');
    expect(placed).toHaveLength(1);
  });
});
