import { CopyService } from '../controls/test-admission.js';
import { describe, expect, it, afterEach, beforeEach, vi } from 'vitest';
import { MemoryLedger, parseAmount, recipes, formatAmount, userAvailable } from '@intafaced/ledger-client';
import { type LeaderFill, type LookupFollowerFillFeePort, type LookupLeaderFillPort } from './copy-service.js';
import { MemoryCopyFollowStore } from './follow-store.js';
import { UNPUBLISHED_COPY_FEE_SHARE_LAW, type CopyFeeShareLaw, type CopyJurisdictionLaw } from './fee-share-law.js';
import { tradeLedgerOver } from '../ledger-client.js';
const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const FOLLOWER = '00000000-0000-4000-8000-000000000001';
const LEADER = '00000000-0000-4000-8000-000000000002';
const LEADER_B = '00000000-0000-4000-8000-000000000003';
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
    createdAt: new Date(TEST_NOW_MS + 60_000),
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

  it('follow → mirror plan within envelope; cap exceed refuses', async () => {
    let now = new Date('2026-08-07T12:00:00.000Z');
    const svc = new CopyService(new MemoryLedger(), {
      feeShareLaw: publishedFee,
      jurisdictionLaw: publishedJur,
      now: () => now,
      lookupLeaderFill: leaderLookup([
        { fillId: 'fill-cap-1', qty: '0.01', notional: '80' },
        { fillId: 'fill-cap-2', qty: '0.01', notional: '80' },
        { fillId: 'fill-bad-mkt', qty: '1', notional: '10', marketId: 'ETH-USDT' },
        { fillId: 'fill-expired', qty: '0.001', notional: '10' },
      ]),
    });

    const follow = await svc.follow(principal, {
      leaderId: LEADER,
      region: 'sg',
      permittedMarkets: ['BTC-USDT'],
      maxNotionalPerOrder: '100',
      maxAggregateExposure: '150',
      expiresAt: futureExpiry,
    });
    expect(follow.region).toBe('SG');
    expect(follow.maxNotionalPerOrder).toBe('100');

    const plan = await svc.planMirrorForFollow(principal, {
      followId: follow.followId,
      fillId: 'fill-cap-1',
      marketId: 'BTC-USDT',
      side: 'buy',
      qty: '0.01',
      notional: '80',
    });
    expect(plan.notional).toBe('80');
    expect(plan.fillId).toBe('fill-cap-1');
    expect(plan.reason).toBe('within_envelope');

    await expect(
      svc.placeMirrorForFollow(principal, { followId: follow.followId, fillId: plan.fillId, leaderPaper: false }),
    ).rejects.toMatchObject({
      code: 'trade.copy_place_disabled',
    });

    await expect(
      svc.planMirrorForFollow(principal, {
        followId: follow.followId,
        fillId: 'fill-cap-2',
        marketId: 'BTC-USDT',
        side: 'buy',
        qty: '0.01',
        notional: '80',
      }),
    ).rejects.toMatchObject({ code: 'trade.copy_cap_exceeded' });

    await expect(
      svc.planMirrorForFollow(principal, {
        followId: follow.followId,
        fillId: 'fill-bad-mkt',
        marketId: 'ETH-USDT',
        side: 'buy',
        qty: '1',
        notional: '10',
      }),
    ).rejects.toMatchObject({ code: 'trade.copy_market_not_permitted' });

    now = new Date('2100-01-01T00:00:00.000Z');
    await expect(
      svc.planMirrorForFollow(principal, {
        followId: follow.followId,
        fillId: 'fill-expired',
        marketId: 'BTC-USDT',
        side: 'buy',
        qty: '0.001',
        notional: '10',
      }),
    ).rejects.toMatchObject({ code: 'trade.copy_key_expired' });
  });

  it('placeMirror redelivery does not place a second order', async () => {
    let places = 0;
    const svc = new CopyService(new MemoryLedger(), {
      feeShareLaw: publishedFee,
      jurisdictionLaw: publishedJur,
      placeMirrorEnabled: true,
      inspectMarket: async () => ({ paper: false }),
      placeFollowerOrder: async () => {
        places += 1;
        return { orderId: `ord-${places}` };
      },
      lookupLeaderFill: leaderLookup([{ fillId: 'fill-once', qty: '0.01', notional: '50' }]),
    });
    const follow = await svc.follow(principal, {
      leaderId: LEADER,
      region: 'SG',
      permittedMarkets: ['BTC-USDT'],
      maxNotionalPerOrder: '100',
      maxAggregateExposure: '1000',
      expiresAt: futureExpiry,
    });
    await svc.planMirrorForFollow(principal, {
      followId: follow.followId,
      fillId: 'fill-once',
      marketId: 'BTC-USDT',
      side: 'buy',
      qty: '0.01',
      notional: '50',
    });
    await svc.grantSessionKey(principal, { followId: follow.followId });
    const first = await svc.placeMirrorForFollow(principal, {
      followId: follow.followId,
      fillId: 'fill-once',
      leaderPaper: false,
    });
    const second = await svc.placeMirrorForFollow(principal, {
      followId: follow.followId,
      fillId: 'fill-once',
      leaderPaper: false,
    });
    expect(places).toBe(1);
    expect(second.orderId).toBe(first.orderId);
    expect(second.duplicate).toBe(true);
  });

  it('placeMirror refuses blank §8 fee-share — never invents leader_share_bps', async () => {
    const svc = new CopyService(new MemoryLedger(), {
      feeShareLaw: UNPUBLISHED_COPY_FEE_SHARE_LAW,
      jurisdictionLaw: publishedJur,
      placeMirrorEnabled: true,
      placeFollowerOrder: async () => ({ orderId: 'ord-nope' }),
      lookupLeaderFill: leaderLookup([{ fillId: 'fill-blank-env', qty: '0.01', notional: '50' }]),
    });
    const follow = await svc.follow(principal, {
      leaderId: LEADER,
      region: 'SG',
      permittedMarkets: ['BTC-USDT'],
      maxNotionalPerOrder: '100',
      maxAggregateExposure: '1000',
      expiresAt: futureExpiry,
    });
    await svc.planMirrorForFollow(principal, {
      followId: follow.followId,
      fillId: 'fill-blank-env',
      marketId: 'BTC-USDT',
      side: 'buy',
      qty: '0.01',
      notional: '50',
    });
    await expect(
      svc.placeMirrorForFollow(principal, { followId: follow.followId, fillId: 'fill-blank-env', leaderPaper: false }),
    ).rejects.toMatchObject({ code: 'trade.copy_fee_share_blank' });
  });

  it('placeMirror refuses a paper leader fill onto a live market', async () => {
    let places = 0;
    const svc = new CopyService(new MemoryLedger(), {
      feeShareLaw: publishedFee,
      jurisdictionLaw: publishedJur,
      placeMirrorEnabled: true,
      inspectMarket: async () => ({ paper: false }),
      placeFollowerOrder: async () => {
        places += 1;
        return { orderId: 'ord-live' };
      },
      lookupLeaderFill: leaderLookup([{ fillId: 'fill-paper', qty: '0.01', notional: '50' }]),
    });
    const follow = await svc.follow(principal, {
      leaderId: LEADER,
      region: 'SG',
      permittedMarkets: ['BTC-USDT'],
      maxNotionalPerOrder: '100',
      maxAggregateExposure: '1000',
      expiresAt: futureExpiry,
    });
    await svc.planMirrorForFollow(principal, {
      followId: follow.followId,
      fillId: 'fill-paper',
      marketId: 'BTC-USDT',
      side: 'buy',
      qty: '0.01',
      notional: '50',
    });
    await svc.grantSessionKey(principal, { followId: follow.followId });
    await expect(
      svc.placeMirrorForFollow(principal, { followId: follow.followId, fillId: 'fill-paper', leaderPaper: true }),
    ).rejects.toMatchObject({ code: 'trade.copy_paper_live_forbidden' });
    expect(places).toBe(0);
  });

  it('settleFeeShare refuses blank fee law; settles via ledger when published', async () => {
    const blank = new CopyService(new MemoryLedger(), {
      feeShareLaw: UNPUBLISHED_COPY_FEE_SHARE_LAW,
      jurisdictionLaw: publishedJur,
    });
    const f0 = await blank.follow(principal, {
      leaderId: LEADER,
      region: 'SG',
      permittedMarkets: ['BTC-USDT'],
      maxNotionalPerOrder: '1000',
      maxAggregateExposure: '10000',
      expiresAt: futureExpiry,
    });
    await expect(
      blank.settleFeeShare(principal, {
        followId: f0.followId,
        fillId: 'fill-x',
        assetId: 'USDT',
        followerFillNotional: '1000',
        protocolFeeBps: 10,
      }),
    ).rejects.toMatchObject({ code: 'trade.copy_fee_share_blank' });

    const ledger = new MemoryLedger();
    await ledger.post(
      recipes.deposit({
        userId: FOLLOWER,
        assetId: 'USDT',
        amount: parseAmount('100'),
        rail: 'test',
        railRef: 'copy-svc',
      }),
    );
    await ledger.post(
      recipes.feeCharge({
        mode: 'asset',
        chargeId: 'svc-seed',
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
      lookupFollowerFillFee: lookupFillFee('1'),
      lookupLeaderFill: anyLeaderFill(),
    });
    const follow = await svc.follow(principal, {
      leaderId: LEADER,
      region: 'SG',
      permittedMarkets: ['BTC-USDT'],
      maxNotionalPerOrder: '1000',
      maxAggregateExposure: '10000',
      expiresAt: futureExpiry,
    });
    await planOneMirror(svc, follow.followId, 'fill-ok');
    const settled = await svc.settleFeeShare(principal, {
      followId: follow.followId,
      fillId: 'fill-ok',
      assetId: 'USDT',
      followerFillNotional: '1000',
      protocolFeeBps: 10,
    });
    expect(settled.settled).toBe(true);
    expect(settled.cappedLeaderShare).toBe('0.5');
    expect(formatAmount((await ledger.balance(userAvailable(LEADER, 'USDT'))).amount)).toBe('0.5');
    expect(ledger.reconcile()).toEqual({ ok: true });
  });

  it('settleFeeShare omitted fillFeeAmount uses fills.fee_amount — never notional×bps', async () => {
    const ledger = new MemoryLedger();
    await ledger.post(
      recipes.deposit({
        userId: FOLLOWER,
        assetId: 'USDT',
        amount: parseAmount('100'),
        rail: 'test',
        railRef: 'copy-fill-fee',
      }),
    );
    await ledger.post(
      recipes.feeCharge({
        mode: 'asset',
        chargeId: 'copy-fill-fee-seed',
        userId: FOLLOWER,
        module: 'trade',
        assetId: 'USDT',
        amount: parseAmount('10'),
      }),
    );

    const fillId = 'fill-actual-fee';
    const svc = new CopyService(ledger, {
      feeSharePoster: tradeLedgerOver(ledger),
      feeShareLaw: publishedFee,
      jurisdictionLaw: publishedJur,
      lookupLeaderFill: anyLeaderFill(),
      lookupFollowerFillFee: async (id) =>
        id === fillId
          ? {
              fillId,
              userId: FOLLOWER,
              feeAsset: 'USDT',
              feeAmount: parseAmount('0.7'),
              createdAt: new Date(TEST_NOW_MS + 60_000),
            }
          : null,
    });
    const follow = await svc.follow(principal, {
      leaderId: LEADER,
      region: 'SG',
      permittedMarkets: ['BTC-USDT'],
      maxNotionalPerOrder: '1000',
      maxAggregateExposure: '10000',
      expiresAt: futureExpiry,
    });
    await planOneMirror(svc, follow.followId, fillId);
    const settled = await svc.settleFeeShare(principal, {
      followId: follow.followId,
      fillId,
      assetId: 'USDT',
      followerFillNotional: '1000',
      protocolFeeBps: 10_000,
    });
    expect(settled.settled).toBe(true);
    expect(settled.protocolFee).toBe('0.7');
    expect(settled.cappedLeaderShare).toBe('0.35');
    expect(formatAmount((await ledger.balance(userAvailable(LEADER, 'USDT'))).amount)).toBe('0.35');
    expect(ledger.reconcile()).toEqual({ ok: true });
  });

  it('settleFeeShare omitted fillFeeAmount without a fill row refuses — never invents', async () => {
    const svc = new CopyService(new MemoryLedger(), {
      feeShareLaw: publishedFee,
      jurisdictionLaw: publishedJur,
      lookupLeaderFill: anyLeaderFill(),
    });
    const follow = await svc.follow(principal, {
      leaderId: LEADER,
      region: 'SG',
      permittedMarkets: ['BTC-USDT'],
      maxNotionalPerOrder: '1000',
      maxAggregateExposure: '10000',
      expiresAt: futureExpiry,
    });
    await planOneMirror(svc, follow.followId, 'fill-no-row');
    await expect(
      svc.settleFeeShare(principal, {
        followId: follow.followId,
        fillId: 'fill-no-row',
        assetId: 'USDT',
        followerFillNotional: '1000',
        protocolFeeBps: 10_000,
      }),
    ).rejects.toMatchObject({ code: 'trade.copy_settle_refused' });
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
          createdAt: new Date(TEST_NOW_MS + 60_000),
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

  it('settleFeeShare UUID trailing space / case aliases share one fill — never double-pay', async () => {
    const fillId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const pgUuidLookup: LookupFollowerFillFeePort = async (raw) => {
      const id = raw.trim();
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return null;
      if (id.toLowerCase() !== fillId) return null;
      return {
        fillId,
        userId: FOLLOWER,
        feeAsset: 'USDT',
        feeAmount: parseAmount('1'),
        createdAt: new Date(TEST_NOW_MS + 60_000),
      };
    };
    const ledger = new MemoryLedger();
    await ledger.post(
      recipes.deposit({
        userId: FOLLOWER,
        assetId: 'USDT',
        amount: parseAmount('100'),
        rail: 'test',
        railRef: 'copy-uuid-alias',
      }),
    );
    await ledger.post(
      recipes.feeCharge({
        mode: 'asset',
        chargeId: 'copy-uuid-alias-fee',
        userId: FOLLOWER,
        module: 'trade',
        assetId: 'USDT',
        amount: parseAmount('10'),
      }),
    );
    const store = new MemoryCopyFollowStore();
    const svc = new CopyService(ledger, {
      feeSharePoster: tradeLedgerOver(ledger),
      feeShareLaw: publishedFee,
      jurisdictionLaw: publishedJur,
      store,
      lookupFollowerFillFee: pgUuidLookup,
      lookupLeaderFill: anyLeaderFill(),
    });
    const follow = await svc.follow(principal, {
      leaderId: LEADER,
      region: 'SG',
      permittedMarkets: ['BTC-USDT'],
      maxNotionalPerOrder: '1000',
      maxAggregateExposure: '10000',
      expiresAt: futureExpiry,
    });
    await planOneMirror(svc, follow.followId, fillId);
    const settle = (id: string) =>
      svc.settleFeeShare(principal, {
        followId: follow.followId,
        fillId: id,
        assetId: 'USDT',
        followerFillNotional: '1000',
        protocolFeeBps: 10,
      });

    const first = await settle(fillId);
    expect(first.settled).toBe(true);
    expect(first.fillId).toBe(fillId);
    expect(first.cappedLeaderShare).toBe('0.5');
    const afterFirst = (await ledger.balance(userAvailable(LEADER, 'USDT'))).amount;

    const spaced = await settle(`${fillId} `);
    const cased = await settle(fillId.toUpperCase());
    expect(spaced.settled).toBe(true);
    expect(cased.settled).toBe(true);
    expect(spaced.fillId).toBe(fillId);
    expect(cased.fillId).toBe(fillId);
    expect(spaced.cappedLeaderShare).toBe(first.cappedLeaderShare);
    expect(cased.cappedLeaderShare).toBe(first.cappedLeaderShare);

    expect((await ledger.balance(userAvailable(LEADER, 'USDT'))).amount).toBe(afterFirst);
    const stats = await store.getPeriodStats(`${LEADER}:${FOLLOWER}`);
    expect(stats.roundTrips).toBe(1);
    expect(stats.earningsPaid).toBe(parseAmount('0.5'));
    expect(ledger.reconcile()).toEqual({ ok: true });
  });

  it('a redelivered leader fill returns the prior plan and does not bump exposure twice', async () => {
    const store = new MemoryCopyFollowStore();
    const svc = new CopyService(new MemoryLedger(), {
      feeShareLaw: publishedFee,
      jurisdictionLaw: publishedJur,
      store,
      lookupLeaderFill: leaderLookup([
        { fillId: 'leader-fill-abc', qty: '0.01', notional: '80' },
        { fillId: 'leader-fill-def', qty: '0.01', notional: '50' },
      ]),
    });
    const follow = await svc.follow(principal, {
      leaderId: LEADER,
      region: 'SG',
      permittedMarkets: ['BTC-USDT'],
      maxNotionalPerOrder: '100',
      maxAggregateExposure: '500',
      expiresAt: futureExpiry,
    });

    const input = {
      followId: follow.followId,
      fillId: 'leader-fill-abc',
      marketId: 'BTC-USDT' as const,
      side: 'buy' as const,
      qty: '0.01',
      notional: '80',
    };

    const first = await svc.planMirrorForFollow(principal, input);
    expect(first.fillId).toBe('leader-fill-abc');
    expect(first.notional).toBe('80');
    expect(first.nextExposure).toBe('80');
    expect(formatAmount(await store.getExposure(follow.followId))).toBe('80');

    const second = await svc.planMirrorForFollow(principal, input);
    expect(second).toEqual(first);
    expect(formatAmount(await store.getExposure(follow.followId))).toBe('80');

    const claimed = await store.getMirroredFill(follow.followId, 'leader-fill-abc');
    expect(claimed).not.toBeNull();
    expect(formatAmount(claimed!.notional)).toBe('80');

    const third = await svc.planMirrorForFollow(principal, {
      ...input,
      fillId: 'leader-fill-def',
      notional: '50',
    });
    expect(third.nextExposure).toBe('130');
    expect(formatAmount(await store.getExposure(follow.followId))).toBe('130');
  });

  it('eight concurrent settles still hold the earnings cap', async () => {
    const cap = '1';
    const tightCap: CopyFeeShareLaw = {
      published: true,
      leaderShareBps: 5_000,
      earningsCapPerFollower: cap,
      decayRoundTrips: 1000,
      decayShareBps: 1_000,
    };
    const ledger = new MemoryLedger();
    await ledger.post(
      recipes.deposit({
        userId: FOLLOWER,
        assetId: 'USDT',
        amount: parseAmount('5000'),
        rail: 'test',
        railRef: 'copy-race8-seed',
      }),
    );
    await ledger.post(
      recipes.feeCharge({
        mode: 'asset',
        chargeId: 'race8-seed-fee',
        userId: FOLLOWER,
        module: 'trade',
        assetId: 'USDT',
        amount: parseAmount('500'),
      }),
    );
    const store = new MemoryCopyFollowStore();
    const svc = new CopyService(ledger, {
      feeSharePoster: tradeLedgerOver(ledger),
      feeShareLaw: tightCap,
      jurisdictionLaw: publishedJur,
      store,
      lookupFollowerFillFee: lookupFillFee('10'),
      lookupLeaderFill: anyLeaderFill(),
    });
    const follow = await svc.follow(principal, {
      leaderId: LEADER,
      region: 'SG',
      permittedMarkets: ['BTC-USDT'],
      maxNotionalPerOrder: '100000',
      maxAggregateExposure: '100000',
      expiresAt: futureExpiry,
    });
    for (let i = 0; i < 8; i += 1) {
      await planOneMirror(svc, follow.followId, `fill-race8-${i}`);
    }

    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        svc.settleFeeShare(principal, {
          followId: follow.followId,
          fillId: `fill-race8-${i}`,
          assetId: 'USDT',
          followerFillNotional: '10000',
          protocolFeeBps: 10,
        }),
      ),
    );
    expect(results.filter((r) => r.settled)).toHaveLength(1);
    expect((await ledger.balance(userAvailable(LEADER, 'USDT'))).amount).toBe(parseAmount(cap));
    expect((await store.getPeriodStats(`${LEADER}:${FOLLOWER}`)).earningsPaid).toBe(parseAmount(cap));
    expect(ledger.reconcile()).toEqual({ ok: true });
  });

  it('concurrent planMirrorForFollow never exceeds maxAggregateExposure', async () => {
    const store = new MemoryCopyFollowStore();
    const svc = new CopyService(new MemoryLedger(), {
      feeShareLaw: publishedFee,
      jurisdictionLaw: publishedJur,
      store,
      lookupLeaderFill: leaderLookup([
        { fillId: 'fill-conc-btc', qty: '0.01', notional: '100' },
        { fillId: 'fill-conc-eth', qty: '0.01', notional: '100', marketId: 'ETH-USDT' },
      ]),
    });
    const follow = await svc.follow(principal, {
      leaderId: LEADER,
      region: 'SG',
      permittedMarkets: ['BTC-USDT', 'ETH-USDT'],
      maxNotionalPerOrder: '100',
      maxAggregateExposure: '150',
      expiresAt: futureExpiry,
    });

    const attempts = await Promise.allSettled([
      svc.planMirrorForFollow(principal, {
        followId: follow.followId,
        fillId: 'fill-conc-btc',
        marketId: 'BTC-USDT',
        side: 'buy',
        qty: '0.01',
        notional: '100',
      }),
      svc.planMirrorForFollow(principal, {
        followId: follow.followId,
        fillId: 'fill-conc-eth',
        marketId: 'ETH-USDT',
        side: 'buy',
        qty: '0.01',
        notional: '100',
      }),
    ]);

    const fulfilled = attempts.filter((a) => a.status === 'fulfilled');
    const rejected = attempts.filter((a) => a.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({ code: 'trade.copy_cap_exceeded' });

    const exposure = await store.getExposure(follow.followId);
    expect(exposure).toBe(parseAmount('100'));
    expect(exposure <= parseAmount('150')).toBe(true);
  });

  it('redelivered settleFeeShare does not re-bump period stats or double-pay', async () => {
    const ledger = new MemoryLedger();
    await ledger.post(
      recipes.deposit({
        userId: FOLLOWER,
        assetId: 'USDT',
        amount: parseAmount('100'),
        rail: 'test',
        railRef: 'copy-redeliver-seed',
      }),
    );
    await ledger.post(
      recipes.feeCharge({
        mode: 'asset',
        chargeId: 'redeliver-seed-fee',
        userId: FOLLOWER,
        module: 'trade',
        assetId: 'USDT',
        amount: parseAmount('10'),
      }),
    );

    const store = new MemoryCopyFollowStore();
    const svc = new CopyService(ledger, {
      feeSharePoster: tradeLedgerOver(ledger),
      feeShareLaw: publishedFee,
      jurisdictionLaw: publishedJur,
      store,
      lookupFollowerFillFee: lookupFillFee('1'),
      lookupLeaderFill: anyLeaderFill(),
    });
    const follow = await svc.follow(principal, {
      leaderId: LEADER,
      region: 'SG',
      permittedMarkets: ['BTC-USDT'],
      maxNotionalPerOrder: '1000',
      maxAggregateExposure: '10000',
      expiresAt: futureExpiry,
    });
    await planOneMirror(svc, follow.followId, 'fill-once-only');

    const input = {
      followId: follow.followId,
      fillId: 'fill-once-only',
      assetId: 'USDT',
      followerFillNotional: '1000',
      protocolFeeBps: 10,
    } as const;

    const first = await svc.settleFeeShare(principal, input);
    expect(first.settled).toBe(true);
    expect(first.cappedLeaderShare).toBe('0.5');

    const afterFirst = await store.getPeriodStats(`${LEADER}:${FOLLOWER}`);
    expect(afterFirst.earningsPaid).toBe(parseAmount('0.5'));
    expect(afterFirst.roundTrips).toBe(1);

    const leaderAfterFirst = (await ledger.balance(userAvailable(LEADER, 'USDT'))).amount;

    const second = await svc.settleFeeShare(principal, input);
    expect(second.settled).toBe(true);
    expect(second.cappedLeaderShare).toBe(first.cappedLeaderShare);
    expect(second.fillId).toBe(first.fillId);

    const afterSecond = await store.getPeriodStats(`${LEADER}:${FOLLOWER}`);
    expect(afterSecond.earningsPaid).toBe(afterFirst.earningsPaid);
    expect(afterSecond.roundTrips).toBe(1);

    const leaderAfterSecond = (await ledger.balance(userAvailable(LEADER, 'USDT'))).amount;
    expect(leaderAfterSecond).toBe(leaderAfterFirst);
    expect(ledger.reconcile()).toEqual({ ok: true });

    const concurrent = await Promise.all([
      svc.settleFeeShare(principal, input),
      svc.settleFeeShare(principal, input),
      svc.settleFeeShare(principal, input),
    ]);
    expect(concurrent.every((r) => r.settled && r.cappedLeaderShare === first.cappedLeaderShare)).toBe(true);
    const afterConcurrent = await store.getPeriodStats(`${LEADER}:${FOLLOWER}`);
    expect(afterConcurrent.roundTrips).toBe(1);
    expect(afterConcurrent.earningsPaid).toBe(parseAmount('0.5'));
    expect((await ledger.balance(userAvailable(LEADER, 'USDT'))).amount).toBe(leaderAfterFirst);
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

  it('settleFeeShare refuses after envelope expiry — never pays a lapsed follow', async () => {
    let now = new Date('2026-06-01T00:00:00.000Z');
    const ledger = new MemoryLedger();
    await seedHouseFees(ledger, 'copy-expired-follow');
    const svc = new CopyService(ledger, {
      feeSharePoster: tradeLedgerOver(ledger),
      feeShareLaw: publishedFee,
      jurisdictionLaw: publishedJur,
      now: () => now,
      lookupFollowerFillFee: lookupFillFee('1'),
      lookupLeaderFill: anyLeaderFill(),
    });
    const follow = await svc.follow(principal, {
      leaderId: LEADER,
      ...copyEnvelope,
      expiresAt: '2026-06-02T00:00:00.000Z',
    });
    await planOneMirror(svc, follow.followId, 'fill-after-expiry');
    now = new Date('2026-06-03T00:00:00.000Z');

    await expect(
      svc.settleFeeShare(principal, {
        followId: follow.followId,
        fillId: 'fill-after-expiry',
        assetId: 'USDT',
        followerFillNotional: '1000',
        protocolFeeBps: 10,
      }),
    ).rejects.toMatchObject({ code: 'trade.copy_key_expired' });
    expect((await ledger.balance(userAvailable(LEADER, 'USDT'))).amount).toBe(0n);
    expect(ledger.reconcile()).toEqual({ ok: true });
  });

  it('settleFeeShare refuses a second leader on the same fill — one fill one share', async () => {
    const ledger = new MemoryLedger();
    await seedHouseFees(ledger, 'copy-two-leaders', '100');
    await ledger.post(
      recipes.sweepFeesToRewards({
        windowId: 'two-leader-seed',
        sourceModule: 'trade',
        assetId: 'USDT',
        amount: parseAmount('20'),
      }),
    );
    const svc = new CopyService(ledger, {
      feeSharePoster: tradeLedgerOver(ledger),
      feeShareLaw: publishedFee,
      jurisdictionLaw: publishedJur,
      lookupFollowerFillFee: lookupFillFee('1'),
      lookupLeaderFill: anyLeaderFill(),
    });
    const followA = await svc.follow(principal, { leaderId: LEADER, ...copyEnvelope });
    const followB = await svc.follow(principal, { leaderId: LEADER_B, ...copyEnvelope });
    await planOneMirror(svc, followA.followId, 'shared-fill');

    const first = await svc.settleFeeShare(principal, {
      followId: followA.followId,
      fillId: 'shared-fill',
      assetId: 'USDT',
      followerFillNotional: '1000',
      protocolFeeBps: 10,
    });
    expect(first.settled).toBe(true);
    expect(first.cappedLeaderShare).toBe('0.5');

    await expect(
      svc.settleFeeShare(principal, {
        followId: followB.followId,
        fillId: 'shared-fill',
        assetId: 'USDT',
        followerFillNotional: '1000',
        protocolFeeBps: 10,
      }),
    ).rejects.toMatchObject({ code: 'trade.copy_settle_refused' });

    expect((await ledger.balance(userAvailable(LEADER, 'USDT'))).amount).toBe(parseAmount('0.5'));
    expect((await ledger.balance(userAvailable(LEADER_B, 'USDT'))).amount).toBe(0n);
    expect(ledger.reconcile()).toEqual({ ok: true });
  });

  it('settleFeeShare refuses a fill from before the follow — never shares pre-follow volume', async () => {
    const followedAt = new Date('2026-08-01T00:00:00.000Z');
    const ledger = new MemoryLedger();
    await seedHouseFees(ledger, 'copy-pre-follow');
    const svc = new CopyService(ledger, {
      feeSharePoster: tradeLedgerOver(ledger),
      feeShareLaw: publishedFee,
      jurisdictionLaw: publishedJur,
      now: () => followedAt,
      lookupLeaderFill: anyLeaderFill(),
      lookupFollowerFillFee: async (fillId) => ({
        fillId,
        userId: FOLLOWER,
        feeAsset: 'USDT',
        feeAmount: parseAmount('1'),
        createdAt: new Date('2026-07-01T00:00:00.000Z'),
      }),
    });
    const follow = await svc.follow(principal, { leaderId: LEADER, ...copyEnvelope });
    await planOneMirror(svc, follow.followId, 'pre-follow-fill');

    await expect(
      svc.settleFeeShare(principal, {
        followId: follow.followId,
        fillId: 'pre-follow-fill',
        assetId: 'USDT',
        followerFillNotional: '1000',
        protocolFeeBps: 10,
      }),
    ).rejects.toMatchObject({ code: 'trade.copy_settle_refused' });
    expect((await ledger.balance(userAvailable(LEADER, 'USDT'))).amount).toBe(0n);
    expect(ledger.reconcile()).toEqual({ ok: true });
  });

  it('settleFeeShare post-then-throw keeps the fill claim — second leader does not pay', async () => {
    class SweepOkPayoutThrowLedger extends MemoryLedger {
      payoutCalls = 0;
      override async post(request: Parameters<MemoryLedger['post']>[0]) {
        if (request.reason === 'trade.copy.fee_share') {
          this.payoutCalls += 1;
          throw new Error('payout threw after sweep');
        }
        return super.post(request);
      }
    }
    const ledger = new SweepOkPayoutThrowLedger();
    await seedHouseFees(ledger, 'copy-post-then-throw', '100');
    await ledger.post(
      recipes.sweepFeesToRewards({
        windowId: 'post-then-throw-seed',
        sourceModule: 'trade',
        assetId: 'USDT',
        amount: parseAmount('20'),
      }),
    );
    const store = new MemoryCopyFollowStore();
    const svc = new CopyService(ledger, {
      feeSharePoster: tradeLedgerOver(ledger),
      feeShareLaw: publishedFee,
      jurisdictionLaw: publishedJur,
      store,
      lookupFollowerFillFee: lookupFillFee('1'),
      lookupLeaderFill: anyLeaderFill(),
    });
    const followA = await svc.follow(principal, { leaderId: LEADER, ...copyEnvelope });
    const followB = await svc.follow(principal, { leaderId: LEADER_B, ...copyEnvelope });
    await planOneMirror(svc, followA.followId, 'fill-post-then-throw');

    await expect(
      svc.settleFeeShare(principal, {
        followId: followA.followId,
        fillId: 'fill-post-then-throw',
        assetId: 'USDT',
        followerFillNotional: '1000',
        protocolFeeBps: 10,
      }),
    ).rejects.toThrow(/payout threw after sweep/);
    expect(ledger.payoutCalls).toBe(1);
    expect(await store.getSettledFeeShare(followA.followId, 'fill-post-then-throw')).not.toBeNull();

    await expect(
      svc.settleFeeShare(principal, {
        followId: followB.followId,
        fillId: 'fill-post-then-throw',
        assetId: 'USDT',
        followerFillNotional: '1000',
        protocolFeeBps: 10,
      }),
    ).rejects.toMatchObject({ code: 'trade.copy_settle_refused' });
    expect(ledger.payoutCalls).toBe(1);
    expect((await ledger.balance(userAvailable(LEADER, 'USDT'))).amount).toBe(0n);
    expect((await ledger.balance(userAvailable(LEADER_B, 'USDT'))).amount).toBe(0n);
    expect(ledger.reconcile()).toEqual({ ok: true });
  });

  it('leftover pending retry never posts grossLeaderShare when live remaining cap is 0', async () => {
    const tightCap: CopyFeeShareLaw = { ...publishedFee, earningsCapPerFollower: '0.3' };
    class CrashAfterPostStore extends MemoryCopyFollowStore {
      crashAfterPost = true;
      override async runFeeShareSettleOnce(
        followId: Parameters<MemoryCopyFollowStore['runFeeShareSettleOnce']>[0],
        fillId: Parameters<MemoryCopyFollowStore['runFeeShareSettleOnce']>[1],
        run: Parameters<MemoryCopyFollowStore['runFeeShareSettleOnce']>[2],
      ) {
        return super.runFeeShareSettleOnce(followId, fillId, async (ctx) => {
          const record = await run(ctx);
          if (this.crashAfterPost) {
            this.crashAfterPost = false;
            throw new Error('crash after post before UPDATE');
          }
          return record;
        });
      }
    }
    const payoutAmounts: bigint[] = [];
    class SpyLedger extends MemoryLedger {
      override async post(req: Parameters<MemoryLedger['post']>[0]) {
        if (req.reason === 'trade.copy.fee_share') {
          const amount = req.entries[0]?.amount;
          if (amount !== undefined) payoutAmounts.push(amount);
        }
        return super.post(req);
      }
    }
    const ledger = new SpyLedger();
    await seedHouseFees(ledger, 'cap-retry-no-gross', '100');
    const store = new CrashAfterPostStore();
    const svc = new CopyService(ledger, {
      feeSharePoster: tradeLedgerOver(ledger),
      feeShareLaw: tightCap,
      jurisdictionLaw: publishedJur,
      store,
      lookupFollowerFillFee: lookupFillFee('1'),
      lookupLeaderFill: anyLeaderFill(),
    });
    const follow = await svc.follow(principal, { leaderId: LEADER, ...copyEnvelope });
    await planOneMirror(svc, follow.followId, 'fill-no-gross');

    await expect(
      svc.settleFeeShare(principal, {
        followId: follow.followId,
        fillId: 'fill-no-gross',
        assetId: 'USDT',
        followerFillNotional: '1000',
        protocolFeeBps: 10,
      }),
    ).rejects.toThrow(/crash after post before UPDATE/);
    expect(payoutAmounts).toEqual([parseAmount('0.3')]);

    const retried = await svc.settleFeeShare(principal, {
      followId: follow.followId,
      fillId: 'fill-no-gross',
      assetId: 'USDT',
      followerFillNotional: '1000',
      protocolFeeBps: 10,
    });
    expect(retried.settled).toBe(true);
    expect(retried.skippedReason).toBeNull();
    expect(payoutAmounts).toEqual([parseAmount('0.3'), parseAmount('0.3')]);
    expect((await ledger.balance(userAvailable(LEADER, 'USDT'))).amount).toBe(parseAmount('0.3'));
    expect((await store.getPeriodStats(`${LEADER}:${FOLLOWER}`)).earningsPaid).toBe(parseAmount('0.3'));
    expect(ledger.reconcile()).toEqual({ ok: true });
  });

  it('leftover pending retry does not stamp zero_share over a fill the ledger already paid', async () => {
    const decayToZero: CopyFeeShareLaw = {
      ...publishedFee,
      earningsCapPerFollower: '100',
      decayRoundTrips: 1,
      decayShareBps: 0,
    };
    class CrashAfterPostStore extends MemoryCopyFollowStore {
      crashAfterPost = true;
      override async runFeeShareSettleOnce(
        followId: Parameters<MemoryCopyFollowStore['runFeeShareSettleOnce']>[0],
        fillId: Parameters<MemoryCopyFollowStore['runFeeShareSettleOnce']>[1],
        run: Parameters<MemoryCopyFollowStore['runFeeShareSettleOnce']>[2],
      ) {
        return super.runFeeShareSettleOnce(followId, fillId, async (ctx) => {
          const record = await run(ctx);
          if (this.crashAfterPost) {
            this.crashAfterPost = false;
            throw new Error('crash after post before UPDATE');
          }
          return record;
        });
      }
    }
    const ledger = new MemoryLedger();
    await seedHouseFees(ledger, 'cap-retry-no-zero-skip', '100');
    const store = new CrashAfterPostStore();
    const svc = new CopyService(ledger, {
      feeSharePoster: tradeLedgerOver(ledger),
      feeShareLaw: decayToZero,
      jurisdictionLaw: publishedJur,
      store,
      lookupFollowerFillFee: lookupFillFee('1'),
      lookupLeaderFill: anyLeaderFill(),
    });
    const follow = await svc.follow(principal, { leaderId: LEADER, ...copyEnvelope });
    await planOneMirror(svc, follow.followId, 'fill-no-zero-skip');

    await expect(
      svc.settleFeeShare(principal, {
        followId: follow.followId,
        fillId: 'fill-no-zero-skip',
        assetId: 'USDT',
        followerFillNotional: '1000',
        protocolFeeBps: 10,
      }),
    ).rejects.toThrow(/crash after post before UPDATE/);
    expect((await ledger.balance(userAvailable(LEADER, 'USDT'))).amount).toBe(parseAmount('0.5'));

    const retried = await svc.settleFeeShare(principal, {
      followId: follow.followId,
      fillId: 'fill-no-zero-skip',
      assetId: 'USDT',
      followerFillNotional: '1000',
      protocolFeeBps: 10,
    });
    expect(retried.settled).toBe(true);
    expect(retried.skippedReason).toBeNull();
    expect(retried.cappedLeaderShare).toBe('0.5');
    const saved = await store.getSettledFeeShare(follow.followId, 'fill-no-zero-skip');
    expect(saved?.skippedReason).toBeNull();
    expect(saved?.settled).toBe(true);
    expect((await ledger.balance(userAvailable(LEADER, 'USDT'))).amount).toBe(parseAmount('0.5'));
    expect(ledger.reconcile()).toEqual({ ok: true });
  });
});
