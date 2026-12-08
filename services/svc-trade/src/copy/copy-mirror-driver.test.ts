/**
 * The copy driver (CB-copy-10, J-copy-bots-otc-01 #8): each new live fill of a leader becomes one copied order for
 * every active follow whose follower granted automatic copying, placed as that follower through the same plan and
 * place doors a manual copy uses. Nothing is copied without the grant, after a stop or a revoke, outside the
 * follow's markets, or twice.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Principal } from '@intafaced/auth';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { InsufficientFundsError, MemoryLedger, orderHoldAccount, parseAmount, stampPostAttempts } from '@intafaced/ledger-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readyTestAdmission } from '../controls/test-admission.js';
import { AgentAccountError } from '../venue/agent-account.js';
import { AgentVenueRefusal } from '../venue/agent-orders.js';
import { UserVenueDoorError } from '../venue/user-venue-door.js';
import { VenueRefusalError } from '@intafaced/venue-contracts';
import { copyMirrorClientOrderId, type PlaceFollowerOrderInput } from './auto-mirror-place.js';
import type { CopyNotices } from './copy-notices.js';
import { CopyService, type LeaderFill } from './copy-service.js';
import { MemoryCopyFollowStore, SqlCopyFollowStore } from './follow-store.js';
import { parseCopyOwnerDay } from './follow-rules.js';
import type { CopyFeeShareLaw, CopyJurisdictionLaw } from './index.js';
import { dropFollowSessionKey } from './session-key.js';

const drizzle = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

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

/** Each fill is made a second after the one before it, all after the follow starts copying. */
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

describe('the copy driver', () => {
  it('copies a new leader fill once, as the follower, at the fixed amount on the lot step', async () => {
    const ctx = setup([fill('11111111-1111-4111-8111-111111111111')]);
    const follow = await ctx.follow();
    await ctx.svc.grantSessionKey(principal, { followId: follow.followId });

    expect(await ctx.svc.runMirrorSweep()).toEqual({ placed: 1, refused: 0, failed: 0 });
    expect(ctx.placed).toHaveLength(1);
    expect(ctx.placed[0]).toMatchObject({ userId: FOLLOWER, qty: parseAmount('0.00044'), price: parseAmount('45000') });

    // The next sweep sees the copy already placed and places nothing.
    expect(await ctx.svc.runMirrorSweep()).toEqual({ placed: 0, refused: 0, failed: 0 });
    expect(ctx.placed).toHaveLength(1);
  });

  it('copies nothing until the follower grants automatic copying, and nothing after they revoke it', async () => {
    const ctx = setup([fill('22222222-2222-4222-8222-222222222222')]);
    const follow = await ctx.follow();
    expect(await ctx.svc.runMirrorSweep()).toEqual({ placed: 0, refused: 0, failed: 0 });

    await ctx.svc.grantSessionKey(principal, { followId: follow.followId });
    await ctx.svc.killSessionKey(principal, { followId: follow.followId });
    expect(await ctx.svc.runMirrorSweep()).toEqual({ placed: 0, refused: 0, failed: 0 });
    expect(ctx.placed).toEqual([]);
  });

  it('copies nothing for a paused follow, a market outside the follow, or while copy placing is off', async () => {
    const paused = setup([fill('33333333-3333-4333-8333-333333333333')]);
    const p = await paused.follow();
    await paused.svc.grantSessionKey(principal, { followId: p.followId });
    await paused.svc.pause(principal, { followId: p.followId });
    expect(await paused.svc.runMirrorSweep()).toEqual({ placed: 0, refused: 0, failed: 0 });

    const elsewhere = setup([fill('44444444-4444-4444-8444-444444444444', { marketId: 'ETH/USDT' })]);
    const e = await elsewhere.follow();
    await elsewhere.svc.grantSessionKey(principal, { followId: e.followId });
    expect(await elsewhere.svc.runMirrorSweep()).toEqual({ placed: 0, refused: 0, failed: 0 });

    const off = setup([fill('55555555-5555-4555-8555-555555555555')], { placeMirrorEnabled: false });
    const o = await off.follow();
    await off.svc.grantSessionKey(principal, { followId: o.followId });
    expect(await off.svc.runMirrorSweep()).toEqual({ placed: 0, refused: 0, failed: 0 });

    expect([...paused.placed, ...elsewhere.placed, ...off.placed]).toEqual([]);
  });

  it('counts a refused copy and carries on with the next fill', async () => {
    // At 3,000,000 a unit, 20 USDT buys less than one 0.00001 lot, so that copy is refused; the next fill is copied.
    const ctx = setup([
      fill('66666666-6666-4666-8666-666666666666', {
        qty: parseAmount('0.00001'),
        notional: parseAmount('30'),
        price: parseAmount('3000000'),
      }),
      fill('77777777-7777-4777-8777-777777777777'),
    ]);
    const follow = await ctx.follow();
    await ctx.svc.grantSessionKey(principal, { followId: follow.followId });
    expect(await ctx.svc.runMirrorSweep()).toEqual({ placed: 1, refused: 1, failed: 0 });
    expect(ctx.placed).toHaveLength(1);
  });

  it('moves past every fill it dealt with, so a leader with many fills is copied to the newest, each fill once', async () => {
    const ids = ['a1', 'a2', 'a3'].map((n, i) => `aaaaaaa${i}-aaaa-4aaa-8aaa-aaaaaaaaaaa${i}`);
    const ctx = setup(ids.map((id) => fill(id)));
    const follow = await ctx.follow();
    await ctx.svc.grantSessionKey(principal, { followId: follow.followId });
    expect(await ctx.svc.runMirrorSweep({ fillsPerFollow: 2 })).toEqual({ placed: 2, refused: 0, failed: 0 });
    expect(await ctx.svc.runMirrorSweep({ fillsPerFollow: 2 })).toEqual({ placed: 1, refused: 0, failed: 0 });
    expect(await ctx.svc.runMirrorSweep({ fillsPerFollow: 2 })).toEqual({ placed: 0, refused: 0, failed: 0 });
    expect(ctx.placed.map((p) => p.clientOrderId)).toHaveLength(3);
  });

  it('tries a refused fill once: the next sweep does not refuse it again', async () => {
    const ctx = setup([
      fill('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', {
        qty: parseAmount('0.00001'),
        notional: parseAmount('30'),
        price: parseAmount('3000000'),
      }),
    ]);
    const follow = await ctx.follow();
    await ctx.svc.grantSessionKey(principal, { followId: follow.followId });
    expect(await ctx.svc.runMirrorSweep()).toEqual({ placed: 0, refused: 1, failed: 0 });
    expect(await ctx.svc.runMirrorSweep()).toEqual({ placed: 0, refused: 0, failed: 0 });
  });

  it('copies none of the fills the leader made while copying was off, once it is turned back on', async () => {
    const fills = [fill('cccccccc-cccc-4ccc-8ccc-cccccccccccc')];
    const ctx = setup(fills);
    const follow = await ctx.follow();
    await ctx.svc.grantSessionKey(principal, { followId: follow.followId });
    await ctx.svc.killSessionKey(principal, { followId: follow.followId });
    // The leader trades (at NOW + 1s) while copying is off; copying is turned on again after that.
    ctx.at(new Date(NOW.getTime() + 5_000));
    await ctx.svc.grantSessionKey(principal, { followId: follow.followId });
    expect(await ctx.svc.runMirrorSweep()).toEqual({ placed: 0, refused: 0, failed: 0 });
    expect(ctx.placed).toEqual([]);
  });

  it('keeps copying for other follows when one fails, and tries the failed fill again next sweep', async () => {
    const other = { ...principal, sub: LEADER.replace('a2', 'b1'), userId: LEADER.replace('a2', 'b1') } as Principal;
    let broken = true;
    const ctx = setup([fill('dddddddd-dddd-4ddd-8ddd-dddddddddddd')], {
      place: (userId) => {
        if (broken && userId === FOLLOWER) throw new Error('connection reset');
      },
    });
    const mine = await ctx.follow();
    const theirs = await ctx.follow(other);
    await ctx.svc.grantSessionKey(principal, { followId: mine.followId });
    await ctx.svc.grantSessionKey(other, { followId: theirs.followId });
    expect(await ctx.svc.runMirrorSweep()).toEqual({ placed: 1, refused: 0, failed: 1 });
    expect(ctx.placed.map((p) => p.userId)).toEqual([other.userId]);
    broken = false;
    expect(await ctx.svc.runMirrorSweep()).toEqual({ placed: 1, refused: 0, failed: 0 });
    expect(ctx.placed.map((p) => p.userId)).toEqual([other.userId, FOLLOWER]);
  });

  it('copies for a follow with a loss limit while its result reads, and refuses while it cannot', async () => {
    const ok = setup([fill('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee')], {
      readResultFigure: async () => ({ figure: parseAmount('-1'), missing: null }),
    });
    const f = await ok.follow(principal, { maxLoss: '50' });
    await ok.svc.grantSessionKey(principal, { followId: f.followId });
    expect(await ok.svc.runMirrorSweep()).toEqual({ placed: 1, refused: 0, failed: 0 });

    const unread = setup([fill('ffffffff-ffff-4fff-8fff-ffffffffffff')], {
      readResultFigure: async () => ({ figure: null, missing: 'mark' }),
    });
    const g = await unread.follow(principal, { maxLoss: '50' });
    await unread.svc.grantSessionKey(principal, { followId: g.followId });
    expect(await unread.svc.runMirrorSweep()).toEqual({ placed: 0, refused: 1, failed: 0 });
  });

  it('stops placing as the follower once the envelope has expired', async () => {
    const ctx = setup([fill('88888888-8888-4888-8888-888888888888')]);
    const follow = await ctx.follow();
    await ctx.svc.grantSessionKey(principal, { followId: follow.followId });
    ctx.advance(60 * 24 * 60 * 60 * 1000);
    expect(await ctx.svc.runMirrorSweep()).toEqual({ placed: 0, refused: 0, failed: 0 });
    expect(ctx.placed).toEqual([]);
  });
});

describe('a copy the venue or the copy account refuses (#12976)', () => {
  const FIRST = '12976000-0000-4000-8000-000000000001';
  const SECOND = '12976000-0000-4000-8000-000000000002';

  /** Two leader trades; placing the first throws what `refuse` makes, each time it is tried, while it makes one. */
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
      // The second trade is copied; the first is never placed late, at its old price, by a later sweep.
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
    // The copy's hold was posted once and booked (its reply lost); the client's retry is then refused for funds the
    // first attempt already held. That refusal proves nothing about the first attempt, so the fill is not skipped.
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
  // Each copy is 20 USDT on the 0.00001 lot step at 45,000: 0.00044, so 19.8 USDT. Two fit in 40; three do not.
  const COPY = parseAmount('19.8');

  /** Three leader trades; placing the first is refused for good while `refusing()` holds. */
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
      // The refused copy holds nothing: no plan, and the caps count only the two copies placed.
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
    // The skipped fill is never placed late, at its old price; its notice is told again, under the same key.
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

describe('the automatic-copying grant on Postgres', () => {
  let db: TestDatabase | undefined;

  beforeAll(async () => {
    const raw = process.env.TEST_DATABASE_URL?.trim();
    if (!raw) throw new Error('TEST_DATABASE_URL is unset. The copy driver grant test does not start Docker.');
    const url = new URL(raw);
    if (!url.pathname.replace(/^\//, '').endsWith('_test')) url.pathname = '/intafaced_test';
    db = await createTestDatabase({ service: 'trade', url: url.toString(), migrations });
  }, 180_000);

  afterAll(async () => {
    await db?.drop();
  }, 30_000);

  it('keeps the session key hash and the place grant across a restart, and a revoke too', async () => {
    const store = new SqlCopyFollowStore(db!.sql);
    const svc = new CopyService(new MemoryLedger(), {
      accountAdmission: readyTestAdmission(),
      feeShareLaw: fee,
      jurisdictionLaw: jur,
      store,
      now: () => NOW,
    });
    const follow = await svc.follow(principal, {
      leaderId: LEADER,
      region: 'SG',
      permittedMarkets: ['BTC/USDT'],
      maxNotionalPerOrder: '100',
      maxAggregateExposure: '500',
      expiresAt: '2026-12-01T00:00:00.000Z',
    });
    const granted = await svc.grantSessionKey(principal, { followId: follow.followId });
    dropFollowSessionKey(follow.followId); // what a restart does to the in-process copy

    const [row] = await db!.sql<Array<{ session_key_hash: string; place_grant: { sid: string; scopes: string[] } }>>`
      SELECT session_key_hash, place_grant FROM copy_follows WHERE follow_id = ${follow.followId}
    `;
    expect(row?.session_key_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(row?.session_key_hash).not.toContain(granted.sessionKey);
    expect(row?.place_grant).toMatchObject({ sid: principal.sid, scopes: ['trade:read', 'trade:write'] });

    const restarted = await new SqlCopyFollowStore(db!.sql).getFollow(follow.followId);
    expect(restarted).toMatchObject({ sessionKeyRevoked: false, placeGrant: { sid: principal.sid, tier: 'full', mfa: true } });

    expect(restarted?.copyCursor).toEqual({ at: NOW, fillId: null });

    // The cursor only moves forward, and saving the follow leaves it where the driver put it.
    const later = { at: new Date(NOW.getTime() + 1000), fillId: '11111111-1111-4111-8111-111111111111' };
    await store.setCopyCursor(follow.followId, later, 'forward');
    await store.setCopyCursor(follow.followId, { at: NOW, fillId: 'ffffffff-ffff-4fff-8fff-ffffffffffff' }, 'forward');
    await store.saveFollow(restarted!);
    expect((await store.getFollow(follow.followId))?.copyCursor).toEqual(later);
    expect((await store.listCopyingFollows(NOW)).map((f) => f.followId)).toEqual([follow.followId]);

    await svc.killSessionKey(principal, { followId: follow.followId });
    dropFollowSessionKey(follow.followId);
    const killed = await new SqlCopyFollowStore(db!.sql).getFollow(follow.followId);
    expect(killed?.sessionKeyRevoked).toBe(true);
    expect(killed?.placeGrant).toBeUndefined();
    expect(await store.listCopyingFollows(NOW)).toEqual([]);
  });
});
