/**
 * Stop with close-only, the skip log and the close of one copied position (CB-copy-09/10/11), on the copy service
 * with its in-memory store: what the copy driver copies after each control, the one skip row per leader fill and its
 * reason, and each refusal of a close by its typed code with nothing placed.
 */
import type { Principal } from '@intafaced/auth';
import { MemoryLedger, parseAmount } from '@intafaced/ledger-client';
import { describe, expect, it } from 'vitest';
import { readyTestAdmission } from '../controls/test-admission.js';
import { TradeError } from '../spot/types.js';
import { UserVenueDoorError } from '../venue/user-venue-door.js';
import { CopyService } from './copy-service.js';
import type { CopyFeeShareLaw, CopyJurisdictionLaw } from './index.js';
import { copySkipReasonFor } from './skip-log.js';

const FOLLOWER = '00000000-0000-4000-8000-0000000000c1';
const LEADER = '00000000-0000-4000-8000-0000000000c2';
const NOW = new Date('2026-10-24T08:00:00.000Z');
const principal = {
  sub: FOLLOWER,
  userId: FOLLOWER,
  sid: '00000000-0000-4000-8000-0000000000c3',
  scopes: ['trade:read', 'trade:write'],
  tier: 'full',
  mfa: true,
  expiresAt: new Date(NOW.getTime() + 60_000),
} as Principal;
const fee: CopyFeeShareLaw = {
  published: true,
  leaderShareBps: 1337,
  earningsCapPerFollower: '100',
  decayRoundTrips: 0,
  decayShareBps: 4321,
};
const jur: CopyJurisdictionLaw = { published: true, allowedRegions: ['SG'] };

describe('the skip log (CB-copy-11)', () => {
  it('passes followId to listLeaderFillsSince while paused and when flushing paused skips (venue follows)', async () => {
    const venueFill = 'venue:0x1111111111111111111111111111111111111111:1795500000000:sim-fill-1';
    const seenFollowIds: Array<string | undefined> = [];
    const makeSvc = () =>
      new CopyService(new MemoryLedger(), {
        accountAdmission: readyTestAdmission(),
        feeShareLaw: fee,
        jurisdictionLaw: jur,
        placeMirrorEnabled: true,
        now: () => NOW,
        inspectMarket: async () => ({ paper: false, lotSize: parseAmount('0.00001') }),
        placeFollowerOrder: async () => ({ orderId: 'order-1' }),
        lookupLeaderFill: async () => null,
        // Mirrors svc-trade/src/index.ts: a venue follow reads venue fills only when followId is passed.
        listLeaderFillsSince: async (_leaderId, after, _limit, followId) => {
          seenFollowIds.push(followId);
          if (!followId) return [];
          const at = new Date(NOW.getTime() + 1000);
          return at.getTime() > after.at.getTime() ? [{ fillId: venueFill, marketId: 'BTC-USDC', at }] : [];
        },
      });
    const followOn = async (svc: CopyService) => {
      const made = await svc.follow(principal, {
        leaderId: LEADER,
        region: 'SG',
        permittedMarkets: ['BTC-USDC'],
        maxNotionalPerOrder: '100',
        maxAggregateExposure: '500',
        fixedOrderSize: '20',
        expiresAt: '2099-12-01T00:00:00.000Z',
      });
      await svc.grantSessionKey(principal, { followId: made.followId });
      return made.followId;
    };

    const swept = makeSvc();
    const a = await followOn(swept);
    await swept.pause(principal, { followId: a });
    await swept.runMirrorSweep();
    expect((await swept.skipLog(principal, { followId: a })).items).toEqual([
      { leaderFillId: venueFill, reason: 'paused', at: expect.any(String) },
    ]);

    const flushed = makeSvc();
    const b = await followOn(flushed);
    await flushed.pause(principal, { followId: b });
    await flushed.stop(principal, { followId: b, closeOnly: true });
    expect((await flushed.skipLog(principal, { followId: b })).items).toEqual([
      { leaderFillId: venueFill, reason: 'paused', at: expect.any(String) },
    ]);
    expect(seenFollowIds).toEqual([a, b]);
  });

  it('maps each documented refusal to its reason id', () => {
    expect(copySkipReasonFor(new TradeError('x', 'trade.copy_slippage_exceeded' as never))).toBe('copy_slippage_exceeded');
    expect(copySkipReasonFor(new Error('x'))).toBe('refused');
    // A blocking daily loss limit that could not count today's loss refuses as a risk control, as its agent twin does.
    expect(copySkipReasonFor(new UserVenueDoorError('x', 'trade.daily_loss_unreadable', 422))).toBe('risk_control');
    expect(copySkipReasonFor(new UserVenueDoorError('x', 'trade.daily_loss_limit_reached', 422))).toBe('risk_control');
  });
});
