import { CopyService } from '../controls/test-admission.js';
import { describe, expect, it, afterEach, beforeEach, vi } from 'vitest';
import { MemoryLedger, parseAmount, formatAmount } from '@intafaced/ledger-client';
import { type LeaderFill, type LookupLeaderFillPort } from './copy-service.js';
import { MemoryCopyFollowStore } from './follow-store.js';
import { UNPUBLISHED_COPY_FEE_SHARE_LAW, type CopyFeeShareLaw, type CopyJurisdictionLaw } from './fee-share-law.js';
import type { CopiedPosition } from './copied-positions.js';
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

function copiedOpen(symbol: string, open: string): CopiedPosition {
  const qty = parseAmount(open);
  return {
    orderId: `copied-${symbol}`,
    leaderFillId: `lead-${symbol}`,
    symbol,
    marketId: symbol,
    baseAsset: symbol.split('-')[0]!,
    lotSize: parseAmount('0.00001'),
    bought: qty,
    open: qty,
    closing: 0n,
    status: 'open',
    placedAt: new Date('2026-01-01T00:00:00.000Z'),
  };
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

  it('listMyFollows surfaces durable session budget usage after mirrors', async () => {
    const store = new MemoryCopyFollowStore();
    const svc = new CopyService(new MemoryLedger(), {
      feeShareLaw: publishedFee,
      jurisdictionLaw: publishedJur,
      store,
      lookupLeaderFill: leaderLookup([{ fillId: 'fill-desk-exposure', qty: '0.01', notional: '80' }]),
    });
    const follow = await svc.follow(principal, {
      leaderId: LEADER,
      region: 'SG',
      permittedMarkets: ['BTC-USDT'],
      maxNotionalPerOrder: '100',
      maxAggregateExposure: '500',
      expiresAt: futureExpiry,
    });
    expect(follow.currentExposure).toBe('0');
    expect(follow.remainingExposure).toBe('500');

    await svc.planMirrorForFollow(principal, {
      followId: follow.followId,
      fillId: 'fill-desk-exposure',
      marketId: 'BTC-USDT',
      side: 'buy',
      qty: '0.01',
      notional: '80',
    });

    const listed = await svc.listMyFollows(principal, 50);
    expect(listed).toHaveLength(1);
    expect(listed[0]?.currentExposure).toBe('80');
    expect(listed[0]?.remainingExposure).toBe('420');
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

  it('wired placeMirror uses follower placeOrder with plan qty/price — never invents a fill', async () => {
    const placed: { qty: bigint; price: bigint; clientOrderId: string }[] = [];
    const placingUsers: string[] = [];
    const svc = new CopyService(new MemoryLedger(), {
      feeShareLaw: publishedFee,
      jurisdictionLaw: publishedJur,
      placeMirrorEnabled: true,
      inspectMarket: async () => ({ paper: false }),
      placeFollowerOrder: async (placingPrincipal, input) => {
        placingUsers.push(placingPrincipal.userId);
        placed.push({ qty: input.qty, price: input.price, clientOrderId: input.clientOrderId });
        return { orderId: 'ord-1' };
      },
      lookupLeaderFill: leaderLookup([{ fillId: 'fill-place-1', qty: '0.01', notional: '50' }]),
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
      fillId: 'fill-place-1',
      marketId: 'BTC-USDT',
      side: 'buy',
      qty: '0.01',
      notional: '50',
    });
    await svc.grantSessionKey(principal, { followId: follow.followId });
    const out = await svc.placeMirrorForFollow(principal, {
      followId: follow.followId,
      fillId: 'fill-place-1',
      leaderPaper: false,
    });
    expect(out.orderId).toBe('ord-1');
    expect(out.price).toBe('5000');
    expect(placed).toHaveLength(1);
    expect(placingUsers).toEqual([FOLLOWER]);
    expect(placed[0]!.qty).toBe(parseAmount('0.01'));
    expect(placed[0]!.price).toBe(parseAmount('5000'));
    expect(svc.deskStatus().autoMirrorPlace.published).toBe(true);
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

  it('placeMirror refuses when the place flag is off even if the port is wired', async () => {
    let places = 0;
    const svc = new CopyService(new MemoryLedger(), {
      feeShareLaw: publishedFee,
      jurisdictionLaw: publishedJur,
      placeMirrorEnabled: false,
      placeFollowerOrder: async () => {
        places += 1;
        return { orderId: 'ord-nope' };
      },
      lookupLeaderFill: leaderLookup([{ fillId: 'fill-flag-off', qty: '0.01', notional: '50' }]),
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
      fillId: 'fill-flag-off',
      marketId: 'BTC-USDT',
      side: 'buy',
      qty: '0.01',
      notional: '50',
    });
    await expect(
      svc.placeMirrorForFollow(principal, { followId: follow.followId, fillId: 'fill-flag-off', leaderPaper: false }),
    ).rejects.toMatchObject({ code: 'trade.copy_place_disabled' });
    expect(places).toBe(0);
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

  it('follow + exposure survive a process restart (shared durable store)', async () => {
    const store = new MemoryCopyFollowStore();
    const restartFills = leaderLookup([
      { fillId: 'fill-restart-1', qty: '0.01', notional: '40' },
      { fillId: 'fill-restart-2', qty: '0.01', notional: '970' },
    ]);
    const first = new CopyService(new MemoryLedger(), {
      feeShareLaw: publishedFee,
      jurisdictionLaw: publishedJur,
      store,
      lookupLeaderFill: restartFills,
    });
    const follow = await first.follow(principal, {
      leaderId: LEADER,
      region: 'SG',
      permittedMarkets: ['BTC-USDT'],
      maxNotionalPerOrder: '100',
      maxAggregateExposure: '1000',
      expiresAt: futureExpiry,
    });
    await first.planMirrorForFollow(principal, {
      followId: follow.followId,
      fillId: 'fill-restart-1',
      marketId: 'BTC-USDT',
      side: 'buy',
      qty: '0.01',
      notional: '40',
    });

    const second = new CopyService(new MemoryLedger(), {
      feeShareLaw: publishedFee,
      jurisdictionLaw: publishedJur,
      store,
      lookupLeaderFill: restartFills,
    });
    const reloaded = await store.getFollow(follow.followId);
    expect(reloaded).not.toBeNull();
    expect(reloaded!.leaderId).toBe(LEADER);
    expect(formatAmount(await store.getExposure(follow.followId))).toBe('40');

    await expect(
      second.planMirrorForFollow(principal, {
        followId: follow.followId,
        fillId: 'fill-restart-2',
        marketId: 'BTC-USDT',
        side: 'buy',
        qty: '0.01',
        notional: '970',
      }),
    ).rejects.toMatchObject({ code: 'trade.copy_cap_exceeded' });
  });

  it('a sell spends budget like a buy — the cap is cumulative, not net', async () => {
    const store = new MemoryCopyFollowStore();
    const rows: Array<{ fillId: string; qty?: string; notional: string; side?: 'buy' | 'sell'; marketId?: string }> = [];
    const svc = new CopyService(new MemoryLedger(), {
      feeShareLaw: publishedFee,
      jurisdictionLaw: publishedJur,
      store,
      lookupLeaderFill: async (fillId) => leaderLookup(rows)(fillId),
      copiedPositions: async () => [copiedOpen('BTC-USDT', '0.01')],
    });
    const follow = await svc.follow(principal, {
      leaderId: LEADER,
      region: 'SG',
      permittedMarkets: ['BTC-USDT', 'ETH-USDT'],
      maxNotionalPerOrder: '100',
      maxAggregateExposure: '250',
      expiresAt: futureExpiry,
    });
    let fillSeq = 0;
    const mirror = (side: 'buy' | 'sell', notional: string, marketId = 'BTC-USDT') => {
      const fillId = `fill-side-${++fillSeq}`;
      rows.push({ fillId, qty: '0.01', notional, side, marketId });
      return svc.planMirrorForFollow(principal, {
        followId: follow.followId,
        fillId,
        marketId,
        side,
        qty: '0.01',
        notional,
      });
    };

    const bought = await mirror('buy', '100');
    expect(bought.nextExposure).toBe('100');

    const sold = await mirror('sell', '100');
    expect(sold.nextExposure).toBe('200');
    expect(await store.getExposure(follow.followId)).toBe(parseAmount('200'));

    await expect(mirror('buy', '100', 'ETH-USDT')).rejects.toMatchObject({ code: 'trade.copy_cap_exceeded' });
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

  it('concurrent redeliveries of the same fill claim exposure once', async () => {
    const store = new MemoryCopyFollowStore();
    const svc = new CopyService(new MemoryLedger(), {
      feeShareLaw: publishedFee,
      jurisdictionLaw: publishedJur,
      store,
      lookupLeaderFill: leaderLookup([{ fillId: 'leader-fill-race', qty: '0.01', notional: '75' }]),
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
      fillId: 'leader-fill-race',
      marketId: 'BTC-USDT' as const,
      side: 'buy' as const,
      qty: '0.01',
      notional: '75',
    };

    const results = await Promise.all([
      svc.planMirrorForFollow(principal, input),
      svc.planMirrorForFollow(principal, input),
      svc.planMirrorForFollow(principal, input),
    ]);

    for (const r of results) {
      expect(r.fillId).toBe('leader-fill-race');
      expect(r.notional).toBe('75');
      expect(r.nextExposure).toBe('75');
    }
    expect(formatAmount(await store.getExposure(follow.followId))).toBe('75');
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
});
