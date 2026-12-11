import { CopyService } from '../controls/test-admission.js';
import { describe, expect, it } from 'vitest';
import { MemoryLedger, parseAmount, recipes, formatAmount, userAvailable } from '@intafaced/ledger-client';
import { type LeaderFill, type LookupFollowerFillFeePort, type LookupLeaderFillPort } from './copy-service.js';
import { MemoryCopyFollowStore } from './follow-store.js';
import { type CopyFeeShareLaw, type CopyJurisdictionLaw } from './fee-share-law.js';
import { tradeLedgerOver } from '../ledger-client.js';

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

const publishedJur: CopyJurisdictionLaw = {
  published: true,
  allowedRegions: ['SG'],
};

const futureExpiry = '2099-12-01T00:00:00.000Z';

function lookupFillFee(feeAmount: string): LookupFollowerFillFeePort {
  return async (fillId) => ({
    fillId,
    userId: FOLLOWER,
    feeAsset: 'USDT',
    feeAmount: parseAmount(feeAmount),
    createdAt: new Date(Date.now() + 60_000),
  });
}

function anyLeaderFill(leaderId = LEADER): LookupLeaderFillPort {
  return async (fillId) => ({
    fillId,
    userId: leaderId,
    marketId: 'BTC-USDT',
    side: 'buy',
    qty: parseAmount('0.001'),
    notional: parseAmount('10'),
  });
}

function leaderLookup(
  rows: Array<{
    fillId: string;
    qty?: string;
    notional: string;
    side?: 'buy' | 'sell';
    marketId?: string;
    userId?: string;
  }>,
): LookupLeaderFillPort {
  const m = new Map<string, LeaderFill>();
  for (const r of rows) {
    const fillId = r.fillId.trim();
    const row: LeaderFill = {
      fillId,
      userId: r.userId ?? LEADER,
      marketId: r.marketId ?? 'BTC-USDT',
      side: r.side ?? 'buy',
      qty: parseAmount(r.qty ?? '0.01'),
      notional: parseAmount(r.notional),
    };
    m.set(fillId, row);
    m.set(fillId.toLowerCase(), row);
  }
  return async (fillId) => m.get(fillId) ?? m.get(fillId.toLowerCase()) ?? null;
}


describe('CopyService', () => {
  it('deskStatus refuse-closed when §8 blanks', () => {
    const svc = new CopyService(new MemoryLedger());
    const s = svc.deskStatus();
    expect(s.feeSharePublished).toBe(false);
    expect(s.jurisdictionPublished).toBe(false);
    expect(s.blockers.map((b) => b.code)).toEqual([
      'trade.copy_fee_share_blank',
      'trade.copy_jurisdiction_blank',
      'trade.copy_place_disabled',
    ]);
    expect(s).not.toHaveProperty('residual');
    expect(s).not.toHaveProperty('residuals');
    expect(s).not.toHaveProperty('statusLine');
    expect(svc.opsStatus().residual).toContain('leader fee share');
    expect(svc.opsStatus().residual).toContain('served regions');
    expect(svc.opsStatus().residuals.rates).toContain('leader fee share');
    expect(svc.opsStatus().residuals.jurisdiction).toContain('served regions');
    expect(s.sovereign).toEqual({
      shape: 'sovereign',
      custody: false,
      feeModel: 'protocol_fee_share',
      pnlFeeForbidden: true,
      rankingForbidden: true,
      killUnfollowReal: true,
    });
  });









  it('invented caller qty does not plan a mirror without a leader fill', async () => {
    const store = new MemoryCopyFollowStore();
    const svc = new CopyService(new MemoryLedger(), {
      feeShareLaw: publishedFee,
      jurisdictionLaw: publishedJur,
      store,
      lookupLeaderFill: async () => null,
    });
    const follow = await svc.follow(principal, {
      leaderId: LEADER,
      region: 'SG',
      permittedMarkets: ['BTC-USDT'],
      maxNotionalPerOrder: '10000',
      maxAggregateExposure: '100000',
      expiresAt: futureExpiry,
    });

    await expect(
      svc.planMirrorForFollow(principal, {
        followId: follow.followId,
        fillId: 'invented-leader-fill',
        marketId: 'BTC-USDT',
        side: 'buy',
        qty: '99',
        notional: '9999',
      }),
    ).rejects.toMatchObject({ code: 'trade.copy_leader_fill_not_found' });

    expect(formatAmount(await store.getExposure(follow.followId))).toBe('0');
    expect(await store.getMirroredFill(follow.followId, 'invented-leader-fill')).toBeNull();
  });

  it('planMirror uses the leader fill size, not an invented caller qty', async () => {
    const store = new MemoryCopyFollowStore();
    const svc = new CopyService(new MemoryLedger(), {
      feeShareLaw: publishedFee,
      jurisdictionLaw: publishedJur,
      store,
      lookupLeaderFill: leaderLookup([{ fillId: 'real-leader-fill', qty: '0.01', notional: '50', side: 'buy' }]),
    });
    const follow = await svc.follow(principal, {
      leaderId: LEADER,
      region: 'SG',
      permittedMarkets: ['BTC-USDT'],
      maxNotionalPerOrder: '10000',
      maxAggregateExposure: '100000',
      expiresAt: futureExpiry,
    });

    const plan = await svc.planMirrorForFollow(principal, {
      followId: follow.followId,
      fillId: 'real-leader-fill',
      marketId: 'ETH-USDT',
      side: 'sell',
      qty: '99',
      notional: '9999',
    });
    expect(plan.qty).toBe('0.01');
    expect(plan.notional).toBe('50');
    expect(plan.side).toBe('buy');
    expect(plan.marketId).toBe('BTC-USDT');
    expect(formatAmount(await store.getExposure(follow.followId))).toBe('50');
  });

  it('planMirror refuses a fill that is not the followed leader', async () => {
    const store = new MemoryCopyFollowStore();
    const svc = new CopyService(new MemoryLedger(), {
      feeShareLaw: publishedFee,
      jurisdictionLaw: publishedJur,
      store,
      lookupLeaderFill: leaderLookup([{ fillId: 'someone-elses-fill', qty: '0.01', notional: '50', userId: FOLLOWER }]),
    });
    const follow = await svc.follow(principal, {
      leaderId: LEADER,
      region: 'SG',
      permittedMarkets: ['BTC-USDT'],
      maxNotionalPerOrder: '10000',
      maxAggregateExposure: '100000',
      expiresAt: futureExpiry,
    });
    await expect(
      svc.planMirrorForFollow(principal, {
        followId: follow.followId,
        fillId: 'someone-elses-fill',
        marketId: 'BTC-USDT',
        side: 'buy',
        qty: '0.01',
        notional: '50',
      }),
    ).rejects.toMatchObject({ code: 'trade.copy_leader_fill_not_found' });
    expect(formatAmount(await store.getExposure(follow.followId))).toBe('0');
  });









  it('settleFeeShare with no ledger door refuses before reserving, books nothing, and the fill settles once a door is wired', async () => {
    const ledger = new MemoryLedger();
    await ledger.post(recipes.deposit({ userId: FOLLOWER, assetId: 'USDT', amount: parseAmount('100'), rail: 'test', railRef: 'no-door' }));
    await ledger.post(
      recipes.feeCharge({
        mode: 'asset',
        chargeId: 'no-door',
        userId: FOLLOWER,
        module: 'trade',
        assetId: 'USDT',
        amount: parseAmount('10'),
      }),
    );
    const store = new MemoryCopyFollowStore();
    const opts = {
      store,
      feeShareLaw: publishedFee,
      jurisdictionLaw: publishedJur,
      lookupFollowerFillFee: lookupFillFee('1'),
      lookupLeaderFill: anyLeaderFill(),
    };
    const doorless = new CopyService(ledger, opts);
    const follow = await doorless.follow(principal, {
      leaderId: LEADER,
      region: 'SG',
      permittedMarkets: ['BTC-USDT'],
      maxNotionalPerOrder: '1000',
      maxAggregateExposure: '10000',
      expiresAt: futureExpiry,
    });
    await planOneMirror(doorless, follow.followId, 'fill-no-door');
    const settle = { followId: follow.followId, fillId: 'fill-no-door', assetId: 'USDT', followerFillNotional: '1000', protocolFeeBps: 10 };
    await expect(doorless.settleFeeShare(principal, settle)).rejects.toMatchObject({ code: 'trade.copy_settle_refused' });
    expect((await ledger.balance(userAvailable(LEADER, 'USDT'))).amount).toBe(0n);

    const wired = new CopyService(ledger, { ...opts, feeSharePoster: tradeLedgerOver(ledger) });
    const settled = await wired.settleFeeShare(principal, settle);
    expect(settled.settled).toBe(true);
    expect(formatAmount((await ledger.balance(userAvailable(LEADER, 'USDT'))).amount)).toBe('0.5');
    expect(ledger.reconcile()).toEqual({ ok: true });
  });



  it('settleFeeShare posts from the follower fill when it is a different row from the leader fill', async () => {
    const leaderFillId = 'leader-fill-fee-share';
    const followerFillId = 'follower-fill-fee-share';
    const rows = new Map<string, { userId: string; feeAmount: string }>([
      [leaderFillId, { userId: LEADER, feeAmount: '9' }],
      [followerFillId, { userId: FOLLOWER, feeAmount: '0.4' }],
    ]);
    const read = (fillId: string) => rows.get(fillId) ?? null;
    const ledger = new MemoryLedger();
    await ledger.post(
      recipes.deposit({
        userId: FOLLOWER,
        assetId: 'USDT',
        amount: parseAmount('100'),
        rail: 'test',
        railRef: 'copy-two-row-fee',
      }),
    );
    await ledger.post(
      recipes.feeCharge({
        mode: 'asset',
        chargeId: 'copy-two-row-fee-seed',
        userId: FOLLOWER,
        module: 'trade',
        assetId: 'USDT',
        amount: parseAmount('10'),
      }),
    );
    const svc = new CopyService(ledger, {
      feeSharePoster: tradeLedgerOver(ledger),
      feeShareLaw: publishedFee,
      jurisdictionLaw: publishedJur,
      lookupLeaderFill: async (fillId) => {
        const row = read(fillId);
        if (!row) return null;
        return {
          fillId,
          userId: row.userId,
          marketId: 'BTC-USDT',
          side: 'buy' as const,
          qty: parseAmount('0.01'),
          notional: parseAmount('10'),
        };
      },
      lookupFollowerFillFee: async (fillId) => {
        const row = read(fillId);
        if (!row) return null;
        return {
          fillId,
          userId: row.userId,
          feeAsset: 'USDT',
          feeAmount: parseAmount(row.feeAmount),
          createdAt: new Date(Date.now() + 60_000),
        };
      },
    });
    const follow = await svc.follow(principal, {
      leaderId: LEADER,
      region: 'SG',
      permittedMarkets: ['BTC-USDT'],
      maxNotionalPerOrder: '1000',
      maxAggregateExposure: '10000',
      expiresAt: futureExpiry,
    });
    await planOneMirror(svc, follow.followId, leaderFillId);
    const settled = await svc.settleFeeShare(principal, {
      followId: follow.followId,
      fillId: leaderFillId,
      followerFillId,
      assetId: 'USDT',
      followerFillNotional: '1000',
      protocolFeeBps: 10_000,
    });
    expect(settled.settled).toBe(true);
    expect(settled.protocolFee).toBe('0.4');
    expect(settled.cappedLeaderShare).toBe('0.2');
    expect(formatAmount((await ledger.balance(userAvailable(LEADER, 'USDT'))).amount)).toBe('0.2');
    expect(ledger.reconcile()).toEqual({ ok: true });
  });

  it('settleFeeShare using only the leader fill id refuses the follower check', async () => {
    const leaderFillId = 'leader-fill-only';
    const followerFillId = 'follower-fill-unused';
    const rows = new Map<string, { userId: string; feeAmount: string }>([
      [leaderFillId, { userId: LEADER, feeAmount: '9' }],
      [followerFillId, { userId: FOLLOWER, feeAmount: '0.4' }],
    ]);
    const read = (fillId: string) => rows.get(fillId) ?? null;
    const ledger = new MemoryLedger();
    await ledger.post(
      recipes.deposit({
        userId: FOLLOWER,
        assetId: 'USDT',
        amount: parseAmount('100'),
        rail: 'test',
        railRef: 'copy-leader-id-only',
      }),
    );
    await ledger.post(
      recipes.feeCharge({
        mode: 'asset',
        chargeId: 'copy-leader-id-only-seed',
        userId: FOLLOWER,
        module: 'trade',
        assetId: 'USDT',
        amount: parseAmount('10'),
      }),
    );
    const svc = new CopyService(ledger, {
      feeSharePoster: tradeLedgerOver(ledger),
      feeShareLaw: publishedFee,
      jurisdictionLaw: publishedJur,
      lookupLeaderFill: async (fillId) => {
        const row = read(fillId);
        if (!row) return null;
        return {
          fillId,
          userId: row.userId,
          marketId: 'BTC-USDT',
          side: 'buy' as const,
          qty: parseAmount('0.01'),
          notional: parseAmount('10'),
        };
      },
      lookupFollowerFillFee: async (fillId) => {
        const row = read(fillId);
        if (!row) return null;
        return {
          fillId,
          userId: row.userId,
          feeAsset: 'USDT',
          feeAmount: parseAmount(row.feeAmount),
          createdAt: new Date(Date.now() + 60_000),
        };
      },
    });
    const follow = await svc.follow(principal, {
      leaderId: LEADER,
      region: 'SG',
      permittedMarkets: ['BTC-USDT'],
      maxNotionalPerOrder: '1000',
      maxAggregateExposure: '10000',
      expiresAt: futureExpiry,
    });
    await planOneMirror(svc, follow.followId, leaderFillId);
    await expect(
      svc.settleFeeShare(principal, {
        followId: follow.followId,
        fillId: leaderFillId,
        assetId: 'USDT',
        followerFillNotional: '1000',
        protocolFeeBps: 10_000,
      }),
    ).rejects.toThrow(/does not belong to this follower/);
    expect(formatAmount((await ledger.balance(userAvailable(LEADER, 'USDT'))).amount)).toBe('0');
  });















  async function seedHouseFees(ledger: MemoryLedger, railRef: string, house = '10') {
    await ledger.post(
      recipes.deposit({
        userId: FOLLOWER,
        assetId: 'USDT',
        amount: parseAmount('1000'),
        rail: 'test',
        railRef,
      }),
    );
    await ledger.post(
      recipes.feeCharge({
        mode: 'asset',
        chargeId: `${railRef}-fee`,
        userId: FOLLOWER,
        module: 'trade',
        assetId: 'USDT',
        amount: parseAmount(house),
      }),
    );
  }

  const copyEnvelope = {
    region: 'SG' as const,
    permittedMarkets: ['BTC-USDT'],
    maxNotionalPerOrder: '1000',
    maxAggregateExposure: '10000',
    expiresAt: futureExpiry,
  };

  async function planOneMirror(svc: CopyService, followId: string, fillId: string) {
    await svc.planMirrorForFollow(principal, {
      followId,
      fillId,
      marketId: 'BTC-USDT',
      side: 'buy',
      qty: '0.001',
      notional: '10',
    });
  }

















});
