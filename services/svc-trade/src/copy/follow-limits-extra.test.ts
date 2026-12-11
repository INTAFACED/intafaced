import { describe, expect, it } from 'vitest';
import { MemoryLedger, formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client';
import { CopyService } from '../controls/test-admission.js';
import type { LookupLeaderFillPort } from './copy-service.js';
import type { PlaceFollowerOrderInput } from './auto-mirror-place.js';
import type { CopiedPosition } from './copied-positions.js';
import { MemoryCopyFollowStore } from './follow-store.js';
import type { CopyFeeShareLaw, CopyJurisdictionLaw } from './fee-share-law.js';

const FOLLOWER = '00000000-0000-4000-8000-0000000000a1';
const LEADER = '00000000-0000-4000-8000-0000000000a2';
const principal = { userId: FOLLOWER } as import('@intafaced/auth').Principal;
const futureExpiry = '2099-12-01T00:00:00.000Z';

const publishedFee: CopyFeeShareLaw = {
  published: true,
  leaderShareBps: 5_000,
  earningsCapPerFollower: '100',
  decayRoundTrips: 100,
  decayShareBps: 1_000,
};

const publishedJur: CopyJurisdictionLaw = { published: true, allowedRegions: ['SG'] };

function baseFollow(leaderId = LEADER) {
  return {
    leaderId,
    region: 'SG',
    permittedMarkets: ['BTC-USDT', 'ETH-USDT'] as const,
    maxNotionalPerOrder: '1000',
    maxAggregateExposure: '10000',
    expiresAt: futureExpiry,
  };
}

function fill(
  fillId: string,
  input: { qty: string; notional: string; price?: string; marketId?: string; userId?: string; side?: 'buy' | 'sell' },
) {
  return {
    fillId,
    userId: input.userId ?? LEADER,
    marketId: input.marketId ?? 'BTC-USDT',
    side: input.side ?? ('buy' as const),
    qty: parseAmount(input.qty),
    notional: parseAmount(input.notional),
    ...(input.price !== undefined ? { price: parseAmount(input.price) } : {}),
  };
}

function lookup(rows: ReturnType<typeof fill>[]): LookupLeaderFillPort {
  return async (fillId) => rows.find((row) => row.fillId === fillId) ?? null;
}

function service(options: {
  rows?: ReturnType<typeof fill>[];
  store?: MemoryCopyFollowStore;
  place?: (orderId: string) => { orderId: string };
  figure?: () => { figure: Amount | null; missing: string | null };
  places?: { n: number };
  placed?: PlaceFollowerOrderInput[];
  copied?: CopiedPosition[];
}) {
  const places = options.places ?? { n: 0 };
  return new CopyService(new MemoryLedger(), {
    feeShareLaw: publishedFee,
    jurisdictionLaw: publishedJur,
    store: options.store,
    placeMirrorEnabled: true,
    inspectMarket: async () => ({ paper: false }),
    lookupLeaderFill: lookup(options.rows ?? []),
    placeFollowerOrder: async (_principal, input) => {
      options.placed?.push(input);
      places.n += 1;
      return options.place ? options.place(`ord-${places.n}`) : { orderId: `ord-${places.n}` };
    },
    ...(options.figure ? { readResultFigure: async () => options.figure!() } : {}),
    ...(options.copied ? { copiedPositions: async () => options.copied! } : {}),
  });
}



describe('concurrency cap holds new buys only (#12975)', () => {
  it("plans the leader's sell on a follow at its limit, while a new buy is still refused", async () => {
    const store = new MemoryCopyFollowStore();
    const rows = [
      fill('b1', { qty: '0.01', notional: '10', price: '1000' }),
      fill('b2', { qty: '0.01', notional: '10', price: '1000' }),
      fill('s1', { qty: '0.01', notional: '10', price: '1000', side: 'sell' }),
    ];
    const copied: CopiedPosition[] = [];
    const copy = service({ store, rows, copied });
    const followed = await copy.follow(principal, { ...baseFollow(), maxConcurrent: 1 });
    await copy.planMirrorForFollow(principal, {
      followId: followed.followId,
      fillId: 'b1',
      marketId: 'BTC-USDT',
      side: 'buy',
      qty: '0.01',
      notional: '10',
    });
    await copy.grantSessionKey(principal, { followId: followed.followId });
    const first = await copy.placeMirrorForFollow(principal, { followId: followed.followId, fillId: 'b1', leaderPaper: false });
    store.noteMirrorOrderState(first.orderId, 'open');
    copied.push({
      orderId: first.orderId,
      leaderFillId: 'b1',
      symbol: 'BTC-USDT',
      marketId: 'BTC-USDT',
      baseAsset: 'BTC',
      lotSize: parseAmount('0.0001'),
      bought: parseAmount('0.01'),
      open: parseAmount('0.01'),
      closing: 0n,
      status: 'open',
      placedAt: new Date(),
    });

    await expect(
      copy.planMirrorForFollow(principal, {
        followId: followed.followId,
        fillId: 'b2',
        marketId: 'BTC-USDT',
        side: 'buy',
        qty: '0.01',
        notional: '10',
      }),
    ).rejects.toMatchObject({ code: 'trade.copy_concurrency_exceeded' });

    const sell = await copy.planMirrorForFollow(principal, {
      followId: followed.followId,
      fillId: 's1',
      marketId: 'BTC-USDT',
      side: 'sell',
      qty: '0.01',
      notional: '10',
    });
    expect(sell.reason).toBe('within_envelope');
    const closed = await copy.placeMirrorForFollow(principal, { followId: followed.followId, fillId: 's1', leaderPaper: false });
    expect(closed.orderId).toBe('ord-2');
  });
});


describe('leverage is a typed door only', () => {
  it('refuses maxLeverage and creates no follow', async () => {
    const copy = service({});
    await expect(copy.follow(principal, { ...baseFollow(), maxLeverage: '2' })).rejects.toMatchObject({
      code: 'trade.copy_leverage_unsupported',
    });
    expect(await copy.listMyFollows(principal, 10)).toEqual([]);
    const placed: PlaceFollowerOrderInput[] = [];
    const plain = service({ rows: [fill('lev-0', { qty: '1', notional: '100', price: '100' })], placed });
    const followed = await plain.follow(principal, baseFollow());
    await plain.planMirrorForFollow(principal, {
      followId: followed.followId,
      fillId: 'lev-0',
      marketId: 'BTC-USDT',
      side: 'buy',
      qty: '1',
      notional: '100',
    });
    await plain.grantSessionKey(principal, { followId: followed.followId });
    await plain.placeMirrorForFollow(principal, { followId: followed.followId, fillId: 'lev-0', leaderPaper: false });
    expect(placed).toHaveLength(1);
    expect(formatAmount(placed[0]!.price)).toBe('100');
    expect(Object.keys(placed[0]!).filter((key) => /leverage|margin/i.test(key))).toEqual([]);
  });
});



