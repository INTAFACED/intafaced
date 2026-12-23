import { CopyService } from '../controls/test-admission.js';
import { describe, expect, it } from 'vitest';
import { MemoryLedger, parseAmount } from '@intafaced/ledger-client';
import { type LookupLeaderFillPort } from './copy-service.js';
import { bindCopyFollowerLimits } from './follower-limits.js';
import type { CopyFeeShareLaw, CopyJurisdictionLaw } from './fee-share-law.js';

const FOLLOWER = '00000000-0000-4000-8000-000000000001';
const LEADER = '00000000-0000-4000-8000-000000000002';
const principal = { userId: FOLLOWER } as import('@intafaced/auth').Principal;

const publishedFee: CopyFeeShareLaw = {
  published: true,
  leaderShareBps: 5_000,
  earningsCapPerFollower: '100',
  decayRoundTrips: 100,
  decayShareBps: 1_000,
};

const publishedJur: CopyJurisdictionLaw = { published: true, allowedRegions: ['SG'] };

const futureExpiry = '2099-12-01T00:00:00.000Z';

function followerCaps() {
  return {
    maxAllocation: '1000',
    permittedInstruments: ['BTC-USDT', 'ETH-USDT'],
    maxLoss: '50',
  };
}

describe('bindCopyFollowerLimits', () => {
  it('refuses missing follower allocation rather than inheriting the leader', () => {
    try {
      bindCopyFollowerLimits({
        follower: { permittedInstruments: ['BTC-USDT'], maxLoss: '10' },
        leader: { maxAllocation: '9999' },
      });
      expect.unreachable();
    } catch (err) {
      expect(err).toMatchObject({ code: 'trade.copy_limit_missing' });
      expect((err as Error).message).toMatch(/allocation/i);
    }
  });

  it('leader wider allocation / loss never raises follower caps', () => {
    const bound = bindCopyFollowerLimits({
      follower: followerCaps(),
      leader: { maxAllocation: '5000', maxLoss: '500', permittedInstruments: ['BTC-USDT', 'ETH-USDT', 'SOL-USDT'] },
    });
    expect(bound.maxAllocation).toBe(parseAmount('1000'));
    expect(bound.maxLoss).toBe(parseAmount('50'));
    expect(bound.permittedInstruments).toEqual(['BTC-USDT', 'ETH-USDT']);
  });
});

describe('CopyService follower limits the leader cannot widen', () => {
  function svc() {
    const lookupLeaderFill: LookupLeaderFillPort = async (fillId) => {
      if (fillId === 'fill-leader-tight') {
        return { fillId, userId: LEADER, marketId: 'BTC-USDT', side: 'buy', qty: parseAmount('0.01'), notional: parseAmount('80') };
      }
      if (fillId === 'fill-leader-sol') {
        return { fillId, userId: LEADER, marketId: 'ETH-USDT', side: 'buy', qty: parseAmount('1'), notional: parseAmount('10') };
      }
      return { fillId, userId: LEADER, marketId: 'BTC-USDT', side: 'buy', qty: parseAmount('0.001'), notional: parseAmount('10') };
    };
    return new CopyService(new MemoryLedger(), { feeShareLaw: publishedFee, jurisdictionLaw: publishedJur, lookupLeaderFill });
  }

  const baseFollow = {
    leaderId: LEADER,
    region: 'SG',
    permittedMarkets: ['BTC-USDT', 'ETH-USDT'],
    maxNotionalPerOrder: '100',
    maxAggregateExposure: '1000',
    maxLoss: '50',
    expiresAt: futureExpiry,
  };

  it('planMirror refuses when session loss is at the follower loss cap; leader cannot raise it', async () => {
    const copy = svc();
    const follow = await copy.follow(principal, baseFollow);
    await expect(
      copy.planMirrorForFollow(principal, {
        followId: follow.followId,
        fillId: 'fill-loss-cap',
        marketId: 'BTC-USDT',
        side: 'buy',
        qty: '0.001',
        notional: '10',
        sessionLoss: '50',
        leaderSettings: { maxLoss: '500' },
      }),
    ).rejects.toMatchObject({ code: 'trade.copy_cap_exceeded' });
  });

  it('planMirror refuses when a loss cap is set but sessionLoss is missing', async () => {
    const copy = svc();
    const follow = await copy.follow(principal, baseFollow);
    await expect(
      copy.planMirrorForFollow(principal, {
        followId: follow.followId,
        fillId: 'fill-loss-missing',
        marketId: 'BTC-USDT',
        side: 'buy',
        qty: '0.001',
        notional: '10',
      }),
    ).rejects.toMatchObject({ code: 'trade.copy_limit_missing' });
  });
});
