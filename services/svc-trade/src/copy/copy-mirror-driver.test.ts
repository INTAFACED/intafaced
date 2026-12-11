import type { Principal } from '@intafaced/auth';
import { InsufficientFundsError, MemoryLedger, orderHoldAccount, parseAmount, stampPostAttempts } from '@intafaced/ledger-client';
import { describe, expect, it } from 'vitest';
import { readyTestAdmission } from '../controls/test-admission.js';
import { AgentAccountError } from '../venue/agent-account.js';
import { AgentVenueRefusal } from '../venue/agent-orders.js';
import { UserVenueDoorError } from '../venue/user-venue-door.js';
import { VenueRefusalError } from '@intafaced/venue-contracts';
import { copyMirrorClientOrderId, type PlaceFollowerOrderInput } from './auto-mirror-place.js';
import type { CopyNotices } from './copy-notices.js';
import { CopyService, type LeaderFill } from './copy-service.js';
import { MemoryCopyFollowStore } from './follow-store.js';
import { parseCopyOwnerDay } from './follow-rules.js';
import type { CopyFeeShareLaw, CopyJurisdictionLaw } from './index.js';


const FOLLOWER = '00000000-0000-4000-8000-0000000000a1';
const LEADER = '00000000-0000-4000-8000-0000000000a2';
const NOW = new Date('2026-10-24T08:00:00.000Z');
const principal = {
  sub: FOLLOWER,
  userId: FOLLOWER,
  sid: '00000000-0000-4000-8000-0000000000a3',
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

function fill(fillId: string, over: Partial<LeaderFill> = {}): LeaderFill {
  return {
    fillId,
    userId: LEADER,
    marketId: 'BTC/USDT',
    side: 'buy',
    qty: parseAmount('0.001'),
    notional: parseAmount('45'),
    price: parseAmount('45000'),
    ...over,
  };
}

const fillTime = (fills: LeaderFill[], fillId: string) =>
  new Date(NOW.getTime() + (fills.findIndex((f) => f.fillId === fillId) + 1) * 1000);

function setup(
  fills: LeaderFill[],
  opts: {
    placeMirrorEnabled?: boolean;
    place?: (userId: string, input: PlaceFollowerOrderInput) => void;
    notices?: CopyNotices;
    readResultFigure?: () => Promise<{ figure: bigint | null; missing: string | null }>;
    store?: MemoryCopyFollowStore;
  } = {},
) {
  const placed: Array<{ userId: string; qty: bigint; price: bigint; clientOrderId: string }> = [];
  let clock = NOW;
  const svc = new CopyService(new MemoryLedger(), {
    accountAdmission: readyTestAdmission(),
    feeShareLaw: fee,
    jurisdictionLaw: jur,
    placeMirrorEnabled: opts.placeMirrorEnabled ?? true,
    now: () => clock,
    inspectMarket: async () => ({ paper: false, lotSize: parseAmount('0.00001') }),
    ...(opts.readResultFigure ? { readResultFigure: opts.readResultFigure } : {}),
    ...(opts.notices ? { notices: opts.notices } : {}),
    ...(opts.store ? { store: opts.store } : {}),
    ownerDay: parseCopyOwnerDay('0'),
    placeFollowerOrder: async (p, input) => {
      opts.place?.(p.userId, input);
      placed.push({ userId: p.userId, qty: input.qty, price: input.price, clientOrderId: input.clientOrderId });
      return { orderId: `order-${placed.length}` };
    },
    lookupLeaderFill: async (fillId) => fills.find((f) => f.fillId === fillId) ?? null,
    listLeaderFillsSince: async (leaderId, after, limit) =>
      fills
        .filter((f) => f.userId === leaderId)
        .map((f) => ({ fillId: f.fillId, marketId: f.marketId, at: fillTime(fills, f.fillId) }))
        .filter((f) => f.at.getTime() > after.at.getTime() || (f.at.getTime() === after.at.getTime() && f.fillId > (after.fillId ?? '')))
        .slice(0, limit),
  });
  const follow = async (
    who: Principal = principal,
    extra: { maxLoss?: string; maxAggregateExposure?: string; maxNotionalPerOrder?: string } = {},
  ) => {
    return svc.follow(who, {
      leaderId: LEADER,
      region: 'SG',
      permittedMarkets: ['BTC/USDT'],
      maxNotionalPerOrder: '100',
      maxAggregateExposure: '500',
      ...extra,
      fixedOrderSize: '20',
      expiresAt: '2026-12-01T00:00:00.000Z',
    });
  };
  return {
    svc,
    placed,
    follow,
    advance: (ms: number) => (clock = new Date(clock.getTime() + ms)),
    at: (when: Date) => (clock = when),
  };
}


describe('a copy the venue or the copy account refuses (#12976)', () => {
  const FIRST = '12976000-0000-4000-8000-000000000001';
  const SECOND = '12976000-0000-4000-8000-000000000002';

  async function twoTrades(refuse: () => Error | null) {
    const told: Array<{ leaderFillId: string; reason: string }> = [];
    let followId = '';
    const ctx = setup([fill(FIRST), fill(SECOND)], {
      notices: {
        skipped: async (n) => void told.push({ leaderFillId: n.leaderFillId, reason: n.reason }),
        stopped: async () => {},
      },
      place: (_userId, input) => {
        const err = input.clientOrderId === copyMirrorClientOrderId(followId, FIRST) ? refuse() : null;
        if (err) throw err;
      },
    });
    const follow = await ctx.follow();
    followId = follow.followId;
    await ctx.svc.grantSessionKey(principal, { followId });
    return { ctx, told, followId };
  }

  const finals: Array<[string, () => Error, string]> = [
    [
      'under the venue minimum',
      () =>
        new AgentVenueRefusal(
          { venueId: 'test-venue', code: 'order_below_venue_min', detail: 'order value is below the market minimum of 10 USDC' },
          'TEST venue',
          'copy:mirror',
        ),
      'refused',
    ],
    [
      'too little on the copy account',
      () =>
        new AgentVenueRefusal(
          { venueId: 'test-venue', code: 'insufficient_balance', detail: 'not enough USDC' },
          'TEST venue',
          'copy:mirror',
        ),
      'insufficient_funds',
    ],
    [
      'past the size cap',
      () => new AgentAccountError('agents.order_size_cap_exceeded', 'this order is 20 USDC; your per-order size cap is 10 USDC', 422),
      'max_copy_total',
    ],
    [
      'past the daily loss cap',
      () => new AgentAccountError('agents.daily_loss_cap_reached', 'your daily loss cap of 5 USDC is reached', 422),
      'risk_control',
    ],
    [
      'on a closed copy account',
      () => new AgentAccountError('agents.account_not_open', 'agent account a1 is closed; nothing is placed', 409),
      'refused',
    ],
    [
      'by the venue door',
      () => new UserVenueDoorError('the person is past their daily loss limit', 'trade.daily_loss_limit_reached', 409),
      'risk_control',
    ],
  ];

  for (const [why, refuse, reason] of finals) {
    it(`skips a copy ${why} once, with its reason and one notice, and copies the next trade`, async () => {
      const { ctx, told, followId } = await twoTrades(refuse);
      expect(await ctx.svc.runMirrorSweep()).toEqual({ placed: 1, refused: 1, failed: 0 });
      expect(await ctx.svc.runMirrorSweep()).toEqual({ placed: 0, refused: 0, failed: 0 });
      expect(ctx.placed.map((p) => p.clientOrderId)).toEqual([copyMirrorClientOrderId(followId, SECOND)]);
      const log = await ctx.svc.skipLog(principal, { followId });
      expect(log.items.map((r) => ({ leaderFillId: r.leaderFillId, reason: r.reason }))).toEqual([{ leaderFillId: FIRST, reason }]);
      expect(told).toEqual([{ leaderFillId: FIRST, reason }]);
    });
  }

  const passing: Array<[string, () => Error]> = [
    ['the venue is down', () => new VenueRefusalError({ venueId: 'test-venue', code: 'venue_down', detail: 'the venue did not answer' })],
    [
      'a read the door could not make just now',
      () => new UserVenueDoorError('the wallet connection could not be read just now', 'trade.wallet_connection_unavailable', 503),
    ],
    ['the same order still being sent', () => new UserVenueDoorError('this key is being sent', 'idempotency.in_progress', 409)],
  ];

  for (const [why, refuse] of passing) {
    it(`tries a copy again when ${why}, skipping nothing and telling nobody`, async () => {
      let down = true;
      const { ctx, told, followId } = await twoTrades(() => (down ? refuse() : null));
      expect(await ctx.svc.runMirrorSweep()).toEqual({ placed: 0, refused: 0, failed: 1 });
      expect(ctx.placed).toEqual([]);
      down = false;
      expect(await ctx.svc.runMirrorSweep()).toEqual({ placed: 2, refused: 0, failed: 0 });
      expect(ctx.placed.map((p) => p.clientOrderId)).toEqual([FIRST, SECOND].map((id) => copyMirrorClientOrderId(followId, id)));
      expect((await ctx.svc.skipLog(principal, { followId })).items).toEqual([]);
      expect(told).toEqual([]);
    });
  }
  it('tries a copy again when the ledger refused a retried hold whose earlier attempt booked it, skipping nothing', async () => {
    const book = new MemoryLedger();
    const orderId = '12976000-0000-4000-8000-0000000000f1';
    await book.postRecipe({
      recipe: 'deposit',
      input: { userId: FOLLOWER, assetId: 'USDT', amount: '20', rail: 'test', railRef: 'TEST-copy' },
    });
    await book.postRecipe({ recipe: 'orderHold', input: { orderId, userId: FOLLOWER, assetId: 'USDT', amount: '20' } });
    let retried = true;
    const { ctx, told, followId } = await twoTrades(() => {
      if (!retried) return null;
      const err = new InsufficientFundsError(`user:${FOLLOWER}:USDT:available`, 'USDT', '20', '0');
      stampPostAttempts(err, 2);
      return err;
    });
    expect(await ctx.svc.runMirrorSweep()).toEqual({ placed: 0, refused: 0, failed: 1 });
    expect((await ctx.svc.skipLog(principal, { followId })).items).toEqual([]);
    expect(told).toEqual([]);
    expect((await book.balance(orderHoldAccount(FOLLOWER, 'USDT', orderId))).amount).toBe(parseAmount('20'));
    retried = false;
    expect(await ctx.svc.runMirrorSweep()).toEqual({ placed: 2, refused: 0, failed: 0 });
    expect(ctx.placed.map((p) => p.clientOrderId)).toEqual([FIRST, SECOND].map((id) => copyMirrorClientOrderId(followId, id)));
  });
});

describe('a copy refused at placing gives back what its plan took (#12985)', () => {
  const ids = [1, 2, 3].map((n) => `12985000-0000-4000-8000-00000000000${n}`);
  const [FIRST, SECOND, THIRD] = ids as [string, string, string];
  const closed = () => new AgentAccountError('agents.account_not_open', 'agent account a1 is closed; nothing is placed', 409);
  const COPY = parseAmount('19.8');

  async function threeTrades(
    limits: { maxAggregateExposure?: string; maxPerMarket?: string; maxPerDay?: string },
    opts: { refusing?: () => boolean; notices?: CopyNotices; store?: MemoryCopyFollowStore } = {},
  ) {
    let followId = '';
    const refusing = opts.refusing ?? (() => true);
    const store = opts.store ?? new MemoryCopyFollowStore();
    const ctx = setup(
      ids.map((id) => fill(id)),
      {
        store,
        ...(opts.notices ? { notices: opts.notices } : {}),
        place: (_userId, input) => {
          if (refusing() && input.clientOrderId === copyMirrorClientOrderId(followId, FIRST)) throw closed();
        },
      },
    );
    const follow = await ctx.follow(
      principal,
      limits.maxAggregateExposure
        ? { maxAggregateExposure: limits.maxAggregateExposure, maxNotionalPerOrder: limits.maxAggregateExposure }
        : {},
    );
    followId = follow.followId;
    if (limits.maxPerMarket || limits.maxPerDay) {
      await ctx.svc.amendFollow(principal, {
        followId,
        ...(limits.maxPerMarket ? { maxPerMarket: limits.maxPerMarket } : {}),
        ...(limits.maxPerDay ? { maxPerDay: limits.maxPerDay } : {}),
      });
    }
    await ctx.svc.grantSessionKey(principal, { followId });
    const copied = () => ctx.placed.map((p) => p.clientOrderId);
    const clientId = (fillId: string) => copyMirrorClientOrderId(followId, fillId);
    return { ctx, store, followId, copied, clientId };
  }

  const caps: Array<[string, { maxAggregateExposure?: string; maxPerMarket?: string; maxPerDay?: string }]> = [
    ['most in total', { maxAggregateExposure: '40' }],
    ['most per contract', { maxPerMarket: '40' }],
    ['most per day', { maxPerDay: '40' }],
  ];

  for (const [cap, limits] of caps) {
    it(`a follow whose ${cap} fits two copies copies the two trades after the refused one`, async () => {
      const { ctx, store, followId, copied, clientId } = await threeTrades(limits);
      expect(await ctx.svc.runMirrorSweep()).toEqual({ placed: 2, refused: 1, failed: 0 });
      expect(copied()).toEqual([clientId(SECOND), clientId(THIRD)]);
      expect(await store.getMirroredFill(followId, FIRST)).toBeNull();
      expect(await store.getExposure(followId)).toBe(COPY * 2n);
      expect(await store.sumCopiedBuys(followId, {})).toBe(COPY * 2n);
      const log = await ctx.svc.skipLog(principal, { followId });
      expect(log.items.map((r) => r.leaderFillId)).toEqual([FIRST]);
    });
  }

  it('a sweep stopped after the skip row and before the cursor moves places nothing for that fill once the refusal clears', async () => {
    let refusing = true;
    let fail = true;
    const told: string[] = [];
    const notices: CopyNotices = {
      skipped: async (n) => {
        if (fail) {
          fail = false;
          throw new Error('process stopped');
        }
        told.push(n.leaderFillId);
      },
      stopped: async () => {},
    };
    const { ctx, store, followId, copied, clientId } = await threeTrades({}, { refusing: () => refusing, notices });
    expect(await ctx.svc.runMirrorSweep()).toEqual({ placed: 0, refused: 1, failed: 1 });
    expect(copied()).toEqual([]);
    refusing = false;
    expect(await ctx.svc.runMirrorSweep()).toEqual({ placed: 2, refused: 0, failed: 0 });
    expect(copied()).toEqual([clientId(SECOND), clientId(THIRD)]);
    expect(told).toEqual([FIRST]);
    expect(await store.getMirroredFill(followId, FIRST)).toBeNull();
    expect(await store.getExposure(followId)).toBe(COPY * 2n);
  });

  it('a sweep stopped after the skip row and before the plan is given back gives it back on the next sweep, once', async () => {
    let refusing = true;
    class StopsOnce extends MemoryCopyFollowStore {
      stop = true;
      override async releaseRefusedMirror(followId: string, fillId: string): Promise<bigint> {
        if (this.stop) {
          this.stop = false;
          throw new Error('process stopped');
        }
        return super.releaseRefusedMirror(followId, fillId);
      }
    }
    const store = new StopsOnce();
    const { ctx, followId, copied, clientId } = await threeTrades({ maxAggregateExposure: '40' }, { refusing: () => refusing, store });
    expect(await ctx.svc.runMirrorSweep()).toEqual({ placed: 0, refused: 1, failed: 1 });
    expect(await store.getExposure(followId)).toBe(COPY);
    refusing = false;
    expect(await ctx.svc.runMirrorSweep()).toEqual({ placed: 2, refused: 0, failed: 0 });
    expect(copied()).toEqual([clientId(SECOND), clientId(THIRD)]);
    expect(await store.getMirroredFill(followId, FIRST)).toBeNull();
    expect(await store.getExposure(followId)).toBe(COPY * 2n);
    expect(await ctx.svc.runMirrorSweep()).toEqual({ placed: 0, refused: 0, failed: 0 });
    expect(await store.getExposure(followId)).toBe(COPY * 2n);
  });
});

