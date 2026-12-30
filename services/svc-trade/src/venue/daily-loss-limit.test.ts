import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it, afterEach, beforeEach, vi } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import type { StepUpCheck } from '@intafaced/contracts';
import { compare, parseAmount } from '@intafaced/ledger-client/money';
import {
  type PlaceUserOrderIntent,
  type PreparedVenueAction,
  type UserVenueFill,
  type UserVenuePosition,
  type VenueCandle,
} from '@intafaced/venue-contracts';
import { seedTestVenue, startTestVenueServer, type TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import { partial } from '@intafaced/service-kit/testing';
import { startOfUtcDay } from './daily-loss.js';
import { HttpUserVenue } from './http-user-venue.js';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { UserVenueDoor, UserVenueDoorError, type BuilderFeeValue } from './user-venue-door.js';
import { DailyLossGuard, LOOSENING_WAIT_MS, VenueDailyLossLimits, changed, changedTomorrow, inForce } from './daily-loss-limit.js';
import { InMemoryDailyLossLimitStore, type DailyLossRecord } from './daily-loss-limit-store.js';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const a = parseAmount;
const USER = '11111111-1111-4111-8111-1111111111d1';
const principal = {
  sub: USER,
  userId: USER,
  sid: '33333333-3333-4333-8333-3333333333d1',
  scopes: ['trade:read', 'trade:write'],
  tier: 'basic',
  mfa: false,
  expiresAt: new Date('2030-01-01T00:00:00Z'),
} as Principal;

const key = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade daily loss limit')));
const owner = key.address.toLowerCase();
const signer = { role: 'owner' as const, address: owner };
async function sign(prepared: PreparedVenueAction) {
  const t = prepared.typedData as TestVenueTypedData;
  const signature = await key.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
  return { digest: prepared.digest, signature, signedBy: owner };
}
const noStepUp: StepUpCheck = {
  async require() {
    return { stepUpEventId: 'unused', consumedAt: null, replayed: false };
  },
};
const BUILDER: BuilderFeeValue = { address: '0x00000000000000000000000000000000000000b9', feeBps: a('1') };

let n = 0;
const order = (over: Partial<PlaceUserOrderIntent> = {}): PlaceUserOrderIntent => ({
  kind: 'place_order',
  symbol: 'ETH-PERP',
  side: 'buy',
  type: 'limit',
  amount: a('0.1'),
  price: a('2000'),
  timeInForce: 'GTC',
  reduceOnly: false,
  clientOrderKey: `order:${owner}:dl-${++n}`,
  builderFee: null,
  ...over,
});

function closeServer(server: http.Server) {
  return new Promise<void>((resolve) => {
    server.closeAllConnections();
    server.close(() => resolve());
  });
}

function todayOf(view: {
  today: { loss: string | null; since: string; asOf: string | null; resetsAt: string; reached: boolean; reachedAt?: string | null } | null;
}) {
  if (!view.today) throw new Error('the view counted no loss: only a terms read of a limit never set has none');
  return view.today;
}

describe('the daily loss limit rules', () => {
  const T0 = new Date('2026-11-27T10:00:00Z');
  const rec = (active: DailyLossRecord['active']): DailyLossRecord => ({
    userId: USER,
    venueId: 'v',
    owner,
    asset: 'USDC',
    active,
    pending: null,
    createdAt: T0,
    updatedAt: T0,
  });
  const adv = (limit: string) => ({ mode: 'advisory' as const, limit: a(limit) });
  const blk = (limit: string) => ({ mode: 'blocking' as const, limit: a(limit) });

  // Catches: a limit for tomorrow that holds today, and one that is a way around the 24 hours a looser limit waits.
  it('from tomorrow, a first or a smaller limit begins with the next day; a looser one still waits 24 hours', () => {
    const midnight = new Date('2026-11-28T00:00:00Z');
    const first = changedTomorrow(rec(null), blk('100'), T0);
    expect(first).toMatchObject({ active: null, pending: { terms: blk('100'), effectiveAt: midnight } });
    expect(inForce(first, new Date(midnight.getTime() - 1)).active).toBeNull();
    expect(inForce(first, midnight)).toMatchObject({ active: blk('100'), pending: null });
    // Nothing holds yet, so it goes at once.
    expect(changed(first, null, T0)).toMatchObject({ active: null, pending: null });

    expect(changedTomorrow(rec(blk('100')), blk('50'), T0)).toMatchObject({
      active: blk('100'),
      pending: { terms: blk('50'), effectiveAt: midnight },
    });
    for (const looser of [blk('300'), adv('100')])
      expect(changedTomorrow(rec(blk('100')), looser, T0)).toMatchObject({
        active: blk('100'),
        pending: { terms: looser, effectiveAt: new Date(T0.getTime() + LOOSENING_WAIT_MS) },
      });
  });

  it('a tightening applies at once; a loosening waits exactly 24 hours, then applies', () => {
    const on = changed(rec(null), blk('100'), T0);
    expect(on.active).toEqual(blk('100'));
    expect(on.pending).toBeNull();

    const looser = changed(on, adv('300'), T0);
    expect(looser.active).toEqual(blk('100'));
    expect(looser.pending).toEqual({ terms: adv('300'), effectiveAt: new Date(T0.getTime() + LOOSENING_WAIT_MS) });
    expect(inForce(looser, new Date(T0.getTime() + LOOSENING_WAIT_MS - 1)).active).toEqual(blk('100'));
    expect(inForce(looser, new Date(T0.getTime() + LOOSENING_WAIT_MS))).toMatchObject({ active: adv('300'), pending: null });

    const off = changed(on, null, T0);
    expect(off.active).toEqual(blk('100'));
    expect(inForce(off, new Date(T0.getTime() + LOOSENING_WAIT_MS)).active).toBeNull();
  });
});

describe('the daily loss limit at the door, on the TEST venue', { timeout: 60_000 }, () => {
  let venue: { server: http.Server; sim: TestVenueSimulator; url: string };
  let d: UserVenueDoor;
  const DAY1 = Date.parse('2026-11-27T01:00:00Z');
  let offset = DAY1 - TEST_NOW_MS;
  let held: number | null = null;
  const now = () => new Date(held ?? TEST_NOW_MS + offset);
  const at = (t: number) => {
    held = null;
    offset = t - TEST_NOW_MS;
  };
  const pastUnsignedHold = () => at(now().getTime() + 15_000);
  beforeEach(pastUnsignedHold);
  const store = new InMemoryDailyLossLimitStore();
  const actions = new InMemoryPreparedActionStore();
  const account = () => ({ venueId: venue.sim.venue.id, owner, subAccount: null });

  async function run(intent: Parameters<UserVenueDoor['prepare']>[1]['intent'], actionKey?: string) {
    const prepared = await d.prepare(principal, { owner, signer, intent, ...(actionKey ? { actionKey } : {}) });
    return d.submit(principal, prepared.actionKey, await sign(prepared.prepared));
  }
  const refusalOf = (p: Promise<unknown>) =>
    p.then(
      () => null,
      (e: unknown) => {
        if (e instanceof UserVenueDoorError) return { code: e.code, status: e.status, message: e.message };
        throw e;
      },
    );

  const doorOn = (limitStore: InMemoryDailyLossLimitStore) =>
    new UserVenueDoor({
      connect: () => HttpUserVenue.connect({ baseUrl: venue.url, timeoutMs: 5000 }),
      appEnv: 'test',
      store: actions,
      stepUp: noStepUp,
      builder: BUILDER,
      now,
      listings: new StoreVenueRoutingGate(listedTestStore(['ETH-PERP'])),
      slippageCapBps: 1000,
      closeSlippageBps: 1000,
      dailyLoss: new DailyLossGuard({ store: limitStore, now }),
    });

  beforeAll(async () => {
    venue = await startTestVenueServer({
      host: '127.0.0.1',
      port: 0,
      appEnv: 'test',
      chainId: 84532,
      ordersPerAction: 10,
      clock: now,
    });
    await seedTestVenue(venue.sim);
    venue.sim.deposit(account(), 'USDC', a('100000'), 'deposit:test:daily-loss');
    d = doorOn(store);
    new VenueDailyLossLimits({ door: d, store, now });
    await run({ kind: 'approve_builder_fee', builder: BUILDER.address, maxFeeBps: a('1') }, `builder:${owner}:dl`);
    await run({ kind: 'update_leverage', symbol: 'ETH-PERP', leverageBps: 50_000, marginMode: 'isolated' }, `leverage:${owner}:dl`);
    const entry = order({ type: 'market', timeInForce: 'IOC', amount: a('1'), price: a('3100') });
    expect((await run(entry)).outcome).toMatchObject({ accepted: true, order: { status: 'filled' } });
    const half = order({ side: 'sell', type: 'market', timeInForce: 'IOC', amount: a('0.5'), price: a('2700'), reduceOnly: true });
    expect((await run(half)).outcome).toMatchObject({ accepted: true, order: { status: 'filled' } });
  });
  afterAll(async () => closeServer(venue.server));

  it('turning it off waits 24 hours too; a blocking limit whose loss cannot be read refuses an opening order (fail closed)', async () => {
    const own = new InMemoryDailyLossLimitStore();
    const mine = new VenueDailyLossLimits({ door: d, store: own, now });
    expect(await mine.set(principal, { owner, limit: '50' })).toMatchObject({ active: { mode: 'advisory', limit: '50' }, pending: null });
    const off = await mine.off(principal, owner);
    expect(off).toMatchObject({ active: { mode: 'advisory' }, pending: { terms: null } });
    expect(await mine.set(principal, { owner, limit: '50', mode: 'blocking' })).toMatchObject({
      active: { mode: 'blocking', limit: '50' },
      pending: null,
    });
    const guard = new DailyLossGuard({ store: own, now });
    const v = await d.venue();
    const unreadable = { ...v, fills: async () => Promise.reject(new Error('TEST venue down')) } as typeof v;
    const refused = await refusalOf(
      guard.admit({ principal, venue: unreadable, account: account(), intent: order(), kindOf: async () => 'perpetual' }),
    );
    expect(refused).toMatchObject({ code: 'trade.daily_loss_unreadable', status: 503 });
    expect(
      await guard.admit({
        principal,
        venue: unreadable,
        account: account(),
        intent: order({ side: 'sell', reduceOnly: true }),
        kindOf: async () => 'perpetual',
      }),
    ).toEqual([]);
  });
  // Catches: "from tomorrow" that turns down an order today, because today lost more than that already.
  it('a limit from tomorrow lets today’s orders through, and holds from the next day', async () => {
    const own = new InMemoryDailyLossLimitStore();
    const mine = new VenueDailyLossLimits({ door: d, store: own, now });
    const set = await mine.setForTomorrow(principal, { owner, limit: '0.01', mode: 'blocking' });
    expect(set).toMatchObject({
      active: null,
      pending: { terms: { mode: 'blocking', limit: '0.01' }, effectiveAt: '2026-11-28T00:00:00.000Z' },
      today: { reached: false, resetsAt: '2026-11-28T00:00:00.000Z' },
    });
    expect(compare(a(todayOf(set).loss!), a('0.01'))).toBeGreaterThan(0);
    const guard = new DailyLossGuard({ store: own, now });
    const v = await d.venue();
    const admitted = (venue: typeof v) =>
      guard.admit({ principal, venue, account: account(), intent: order(), kindOf: async () => 'perpetual' });
    expect(await admitted(v)).toEqual([]);
    expect(await own.blocking(v.venue.id, now())).toEqual([]);

    const today = now().getTime();
    at(Date.parse('2026-11-28T00:00:01Z'));
    expect(await own.blocking(v.venue.id, now())).toHaveLength(1);
    const unread = { ...v, fills: async () => Promise.reject(new Error('TEST venue down')) } as typeof v;
    expect(await refusalOf(admitted(unread))).toMatchObject({ code: 'trade.daily_loss_unreadable' });
    at(today);
  });
  it('a fill today whose fee is in a third asset leaves the loss uncounted: blocking refuses an opening order, advisory warns, the view shows no figure', async () => {
    const own = new InMemoryDailyLossLimitStore();
    const mine = new VenueDailyLossLimits({ door: d, store: own, now });
    await mine.set(principal, { owner, limit: '50', mode: 'blocking' });
    const guard = new DailyLossGuard({ store: own, now });
    const v = await d.venue();
    const third = Object.assign(Object.create(v) as typeof v, {
      fills: async (acc: Parameters<typeof v.fills>[0], since: Date) => {
        const read = await v.fills(acc, since);
        const [first] = read.value;
        if (!first) throw new Error('TEST: the venue holds no fill today');
        const { positionBefore: _, ...cash } = first;
        const paidInUsdt = { ...cash, fillId: `${first.fillId}:usdt`, symbol: 'BTC-USDT', feeAsset: 'USDT', realisedPnl: null };
        return { ...read, value: [...read.value, paidInUsdt] };
      },
    });
    const refused = await refusalOf(
      guard.admit({ principal, venue: third, account: account(), intent: order(), kindOf: async () => 'perpetual' }),
    );
    expect(refused).toMatchObject({ code: 'trade.daily_loss_unreadable', status: 422 });
    expect(refused?.message).toContain("can't be counted in USDC");
    const soft = new InMemoryDailyLossLimitStore();
    await new VenueDailyLossLimits({ door: d, store: soft, now }).set(principal, { owner, limit: '50' });
    const warned = await new DailyLossGuard({ store: soft, now }).admit({
      principal,
      venue: third,
      account: account(),
      intent: order(),
      kindOf: async () => 'perpetual',
    });
    expect(warned).toEqual([expect.objectContaining({ code: 'trade.daily_loss_unreadable', loss: null, limit: '50' })]);
    const thirdDoor = partial<UserVenueDoor>({ account: (o: string) => d.account(o), venue: async () => third });
    const view = await new VenueDailyLossLimits({ door: thirdDoor, store: soft, now }).get(principal, owner);
    expect(todayOf(view).loss).toBeNull();
  });

  it('an opening order prepared before the limit is reached is refused at its send and at its prepare again once it is; a close still goes through (#12955)', async () => {
    at(DAY1 + 2 * 86_400_000);
    const blockingStore = new InMemoryDailyLossLimitStore();
    const advisoryStore = new InMemoryDailyLossLimitStore();
    const blockingDoor = doorOn(blockingStore);
    const advisoryDoor = doorOn(advisoryStore);
    const blocking = new VenueDailyLossLimits({ door: blockingDoor, store: blockingStore, now });
    const advisory = new VenueDailyLossLimits({ door: advisoryDoor, store: advisoryStore, now });
    expect(await blocking.set(principal, { owner, limit: '100', mode: 'blocking' })).toMatchObject({
      active: { mode: 'blocking', limit: '100' },
      today: { loss: '0', reached: false },
    });
    expect(await advisory.set(principal, { owner, limit: '1000', mode: 'advisory' })).toMatchObject({ today: { reached: false } });

    const early = order();
    const earlyAnswer = await blockingDoor.prepare(principal, { owner, signer, intent: early });
    expect(earlyAnswer.warnings).toBeUndefined();
    pastUnsignedHold();
    const earlyAdvisory = order();
    const earlyAdvisoryAnswer = await advisoryDoor.prepare(principal, { owner, signer, intent: earlyAdvisory });
    expect(earlyAdvisoryAnswer.warnings).toBeUndefined();

    const taker = { venueId: venue.sim.venue.id, owner: '0x00000000000000000000000000000000000c1955', subAccount: null };
    const takerSigner = { role: 'owner' as const, address: taker.owner };
    venue.sim.deposit(taker, 'USDC', a('100000'), 'deposit:test:daily-loss-taker');
    venue.sim.testApplyUnsigned(taker, takerSigner, {
      kind: 'update_leverage',
      symbol: 'ETH-PERP',
      leverageBps: 50_000,
      marginMode: 'isolated',
    });
    const takerOrder = (over: Partial<PlaceUserOrderIntent>) => order({ clientOrderKey: `order:${taker.owner}:dl-${++n}`, ...over });
    venue.sim.testApplyUnsigned(
      taker,
      takerSigner,
      takerOrder({ side: 'sell', type: 'market', timeInForce: 'IOC', amount: a('5'), price: a('2900') }),
    );
    expect(venue.sim.testApplyUnsigned(taker, takerSigner, takerOrder({ amount: a('2'), price: a('2850') }))).toMatchObject({
      accepted: true,
    });
    pastUnsignedHold();
    const buy = order({ type: 'market', timeInForce: 'IOC', amount: a('1.5'), price: a('3100') });
    const bought = await blockingDoor.prepare(principal, { owner, signer, intent: buy });
    expect((await blockingDoor.submit(principal, bought.actionKey, await sign(bought.prepared))).outcome).toMatchObject({
      accepted: true,
      order: { status: 'filled' },
    });
    const loss = order({ side: 'sell', type: 'market', timeInForce: 'IOC', amount: a('1'), price: a('2800'), reduceOnly: true });
    const lost = await blockingDoor.prepare(principal, { owner, signer, intent: loss });
    expect((await blockingDoor.submit(principal, lost.actionKey, await sign(lost.prepared))).outcome).toMatchObject({
      accepted: true,
      order: { status: 'filled' },
    });
    const today = todayOf(await blocking.get(principal, owner));
    expect(today.reached).toBe(true);
    expect(compare(a(today.loss!), a('150'))).toBeGreaterThanOrEqual(0);

    const refused = await refusalOf(blockingDoor.submit(principal, earlyAnswer.actionKey, await sign(earlyAnswer.prepared)));
    expect(refused).toMatchObject({ code: 'trade.daily_loss_limit_reached', status: 422 });
    expect(refused!.message).toContain('reaching your daily loss limit of 100 USDC');
    expect((await actions.find(USER, earlyAnswer.actionKey))?.signature).toBeNull();
    expect((await venue.sim.orderByClientId(account(), earlyAnswer.prepared.venueClientOrderId!)).value).toBeNull();
    expect(await refusalOf(blockingDoor.prepare(principal, { owner, signer, intent: early }))).toMatchObject({
      code: 'trade.daily_loss_limit_reached',
      status: 422,
    });

    const close = order({ side: 'sell', type: 'market', timeInForce: 'IOC', amount: a('0.5'), price: a('2800'), reduceOnly: true });
    const closing = await blockingDoor.prepare(principal, { owner, signer, intent: close });
    expect(closing.warnings).toBeUndefined();
    expect((await blockingDoor.submit(principal, closing.actionKey, await sign(closing.prepared))).outcome).toMatchObject({
      accepted: true,
      order: { status: 'filled' },
    });

    const tightened = await advisory.set(principal, { owner, limit: '100', mode: 'advisory' });
    expect(tightened).toMatchObject({ active: { mode: 'advisory', limit: '100' }, today: { reached: true } });
    const lossNow = todayOf(tightened).loss!;
    const key = { userId: USER, venueId: venue.sim.venue.id, owner };
    expect(await advisoryStore.warned(key)).toEqual([]);
    const again = await advisoryDoor.prepare(principal, { owner, signer, intent: earlyAdvisory });
    expect(again).toMatchObject({ reused: true, signed: false });
    expect(again.warnings).toEqual([
      expect.objectContaining({ code: 'trade.daily_loss_limit_reached', asset: 'USDC', limit: '100', loss: lossNow }),
    ]);
    const sent = await advisoryDoor.submit(principal, again.actionKey, await sign(again.prepared));
    expect(sent.outcome).toMatchObject({ accepted: true });
    expect(await advisoryStore.warned(key)).toEqual([
      {
        venueClientOrderId: earlyAdvisoryAnswer.prepared.venueClientOrderId,
        asset: 'USDC',
        limit: a('100'),
        loss: a(lossNow),
        warnedAt: expect.any(Date),
      },
    ]);

    const replayed = await advisoryDoor.prepare(principal, { owner, signer, intent: earlyAdvisory });
    expect(replayed).toMatchObject({ reused: true, signed: true });
    expect(replayed.warnings).toBeUndefined();
    expect(await advisoryStore.warned(key)).toHaveLength(1);
    const replayedBuy = await blockingDoor.prepare(principal, { owner, signer, intent: buy });
    expect(replayedBuy).toMatchObject({ reused: true, signed: true });
  });

  // Catches: a covered loss blocking an entry too early, a forfeiture letting it through, or either case locking exits.
  it.each([
    ['-600', '104.5', '501', false],
    ['-424.1', '-71.4', '500', true],
  ] as const)('uses the booked loss for a blocking limit after a %s price result', async (gross, adjustment, limit, blocked) => {
    const own = new InMemoryDailyLossLimitStore();
    const v = await d.venue();
    const told = <T>(value: T) => ({ venueId: v.venue.id, value, asOf: now() });
    const common = { symbol: 'BTC-PERP', amount: a('0.1'), feeAsset: 'USDC', builderFee: a('0') };
    const fills = [
      partial<UserVenueFill>({
        ...common,
        side: 'buy',
        price: a('100000'),
        positionBefore: a('0'),
        realisedPnl: null,
        venueFee: a('4.5'),
        filledAt: new Date(now().getTime() - 1),
      }),
      partial<UserVenueFill>({
        ...common,
        side: 'sell',
        price: a(gross === '-600' ? '94000' : '95759'),
        positionBefore: a('0.1'),
        realisedPnl: a(gross),
        settlementAdjustment: a(adjustment),
        origin: 'liquidation',
        venueFee: a('0'),
        filledAt: now(),
      }),
    ];
    const settled = Object.assign(Object.create(v) as typeof v, {
      positions: async () => told([]),
      fills: async () => told(fills),
      fundingPayments: async () => told([]),
    });
    const guard = new DailyLossGuard({ store: own, now });
    const mine = new VenueDailyLossLimits({
      door: partial<UserVenueDoor>({ account: async () => account(), venue: async () => settled }),
      store: own,
      now,
    });
    const ask = (intent: PlaceUserOrderIntent) =>
      refusalOf(guard.admit({ principal, venue: settled, account: account(), intent, kindOf: async () => 'perpetual' }));
    await own.update({ userId: USER, venueId: v.venue.id, owner }, () => ({
      userId: USER,
      venueId: v.venue.id,
      owner,
      asset: 'USDC',
      active: { mode: 'blocking', limit: a(limit) },
      pending: null,
      createdAt: now(),
      updatedAt: now(),
    }));
    expect((await ask(order()))?.code ?? null).toBe(blocked ? 'trade.daily_loss_limit_reached' : null);
    expect(todayOf(await mine.get(principal, owner))).toMatchObject({ loss: '500', reached: blocked });
    expect(await ask(order({ side: 'sell', reduceOnly: true }))).toBeNull();
  });

  it('an open loss that reaches the limit closes the day for new trades, also when it gets smaller again; exits stay open and the next day starts anew', async () => {
    const start = DAY1 + 5 * 86_400_000;
    at(start);
    const own = new InMemoryDailyLossLimitStore();
    const mine = new VenueDailyLossLimits({ door: d, store: own, now });
    const guard = new DailyLossGuard({ store: own, now });
    const v = await d.venue();
    let open = '-40';
    const told = <T>(value: T) => ({ venueId: v.venue.id, value, asOf: now() });
    const held = partial<typeof v>({
      ...v,
      positions: async () =>
        told([
          partial<UserVenuePosition>({
            symbol: 'ETH-PERP',
            side: 'long',
            size: a('1'),
            markPrice: a('3000'),
            unrealisedPnl: a(open),
          }),
        ]),
      fills: async () =>
        told([
          partial<UserVenueFill>({
            symbol: 'ETH-PERP',
            side: 'buy',
            amount: a('1'),
            price: a('3000'),
            venueFee: a('1'),
            builderFee: a('0'),
            feeAsset: 'USDC',
            realisedPnl: null,
            positionBefore: a('0'),
            filledAt: new Date(start),
          }),
        ]),
      fundingPayments: async () => told([]),
    });
    const seen = new VenueDailyLossLimits({
      door: partial<UserVenueDoor>({ account: (o: string) => d.account(o), venue: async () => held }),
      store: own,
      now,
    });
    const ask = (over: Partial<PlaceUserOrderIntent> = {}) =>
      refusalOf(guard.admit({ principal, venue: held, account: account(), intent: order(over), kindOf: async () => 'perpetual' }));
    await mine.set(principal, { owner, limit: '50', mode: 'blocking' });
    expect(await ask()).toBeNull();
    expect(todayOf(await seen.get(principal, owner))).toMatchObject({ loss: '41', reached: false, reachedAt: null });

    open = '-60';
    expect(await ask()).toMatchObject({ code: 'trade.daily_loss_limit_reached' });
    const reachedAt = now().toISOString();
    open = '-10';
    at(start + 60_000);
    expect(await ask()).toMatchObject({ code: 'trade.daily_loss_limit_reached', status: 422 });
    expect(await ask({ side: 'sell', reduceOnly: true })).toBeNull();
    expect(todayOf(await seen.get(principal, owner))).toMatchObject({ loss: '11', reached: true, reachedAt });
    expect((await own.get({ userId: USER, venueId: venue.sim.venue.id, owner }))?.reachedAt?.toISOString()).toBe(reachedAt);

    // Catches: a limit reached on a borrowed account that kept the person's own account shut for the day after they gave the copy back.
    const whose = { userId: USER, venueId: venue.sim.venue.id, owner };
    await own.forgetReached(whose, now());
    expect(await ask()).toMatchObject({ code: 'trade.daily_loss_limit_reached' });
    await own.forgetReached(whose, new Date(start));
    expect(todayOf(await seen.get(principal, owner))).toMatchObject({ loss: '11', reached: false, reachedAt: null });
    expect(await ask()).toBeNull();
    open = '-60';
    expect(await ask()).toMatchObject({ code: 'trade.daily_loss_limit_reached' });
    open = '-10';

    at(start + 86_400_000);
    const next = partial<typeof v>({
      ...held,
      fills: async () => told([]),
      candles: async () =>
        told([partial<VenueCandle>({ openAt: new Date(startOfUtcDay(now()).getTime() - 3_600_000), closePrice: a('3000') })]),
    });
    expect(
      await refusalOf(
        guard.admit({
          principal,
          venue: next,
          account: account(),
          intent: order(),
          kindOf: async () => 'perpetual',
        }),
      ),
    ).toBeNull();
  });
});
