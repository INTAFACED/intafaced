import type http from 'node:http';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import { formatAmount, parseAmount } from '@intafaced/ledger-client/money';
import {
  encodeVenueWire,
  venueClientOrderId,
  VenueRefusalError,
  type PreparedVenueAction,
  type UserVenue,
  type UserVenueFill,
} from '@intafaced/venue-contracts';
import { triggerMoveAnswerSchema } from '@intafaced/contracts/trade-venue-door';
import { seedTestVenue, startTestVenueServer, type TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import { HttpUserVenue } from './http-user-venue.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { MemoryFreezeRead } from '../quant/live-run/ports.js';
import { InMemoryEngineProtectionStore } from './protection-store.js';
import { ENGINE_LABEL, positionEnded, ProtectionError, VenueProtections } from './protections.js';
import { InMemoryEntryExitStore } from './entry-exit-store.js';
import { VenueEntryExits } from './entry-exits.js';
import { InMemoryServerAgentKeyStore, ServerAgentKeys } from './server-agent-keys.js';
import { UserVenueDoor } from './user-venue-door.js';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
import { requestLane } from './venue-lane.js';
import { watchedVenue } from './watched-venue.test-harness.js';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
let testNowMs = TEST_NOW_MS;
const tickClock = (ms = 1_000) => {
  testNowMs += ms;
  vi.setSystemTime(testNowMs);
};
beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(testNowMs);
});
beforeEach(() => {
  tickClock(60_000);
});
afterAll(() => {
  vi.useRealTimers();
});

const a = parseAmount;
const ETH = 'ETH-PERP';
const USER = '11111111-1111-4111-8111-11111111d303';
const person = {
  sub: USER,
  userId: USER,
  sid: '33333333-3333-4333-8333-3333333333d3',
  scopes: ['trade:read', 'trade:write'],
  tier: 'basic',
  mfa: false,
  expiresAt: new Date(TEST_NOW_MS + 24 * 3_600_000),
} as Principal;
const wallet = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade protections')));
const owner = wallet.address.toLowerCase();
const BUILDER = '0x00000000000000000000000000000000000000b3';
const CLOSE_BPS = 1000;
const REGION = 'DE';

async function signed(prepared: PreparedVenueAction) {
  const t = prepared.typedData as TestVenueTypedData;
  const signature = await wallet.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
  return { digest: prepared.digest, signature, signedBy: owner };
}

async function refused(p: Promise<unknown>): Promise<ProtectionError> {
  try {
    await p;
  } catch (err) {
    if (err instanceof ProtectionError) return err;
    throw err;
  }
  throw new Error('expected a ProtectionError');
}

describe('venue protections (J-derivatives-03)', { timeout: 60_000 }, () => {
  let server: http.Server;
  let sim: TestVenueSimulator;
  let url: string;
  beforeAll(async () => {
    ({ server, sim, url } = await startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', chainId: 84532 }));
    await seedTestVenue(sim);
  });
  afterAll(
    () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  );

  let door: UserVenueDoor;
  let store: InMemoryEngineProtectionStore;
  let p: VenueProtections;
  let exits: VenueEntryExits;
  let exitStore: InMemoryEntryExitStore;
  let told: string[] = [];
  let busDown = false;
  let ahead = 0;
  let n = 0;
  const id = (tag: string) => `${tag}-${(n += 1)}`;
  let identity: Principal['tier'] | 'unreadable' = 'basic';
  let freeze = new MemoryFreezeRead();
  const liveTier = async () => {
    if (identity === 'unreadable') throw new Error('TEST: identity is down');
    return identity;
  };

  async function send(prepared: { actionKey: string; prepared: PreparedVenueAction }) {
    return door.submit(person, prepared.actionKey, await signed(prepared.prepared));
  }

  function doorOn(connect: () => Promise<UserVenue>) {
    return new UserVenueDoor({
      connect,
      appEnv: 'test',
      store: new InMemoryPreparedActionStore(),
      stepUp: { check: async () => ({ ok: true }) } as never,
      builder: { address: BUILDER, feeBps: a('1') },
      listings: new StoreVenueRoutingGate(listedTestStore([ETH])),
      slippageCapBps: 50,
      closeSlippageBps: CLOSE_BPS,
      ordersPageMax: 100,
      now: () => new Date(testNowMs),
    } as never);
  }

  function build(keySeed = 'intafaced unit TEST protection seed') {
    const keys = new InMemoryServerAgentKeyStore();
    const now = () => new Date(testNowMs + ahead);
    exitStore = new InMemoryEntryExitStore();
    exits = new VenueEntryExits({
      door,
      store: exitStore,
      keys: new ServerAgentKeys({ store: keys, keySeed, now }),
      notices: {
        failed: async (e) => {
          if (busDown) throw new Error('TEST: the bus is down');
          told.push(`${e.kind} ${formatAmount(e.triggerPrice)}: ${formatAmount(e.unprotected)} of ${e.symbol}`);
        },
      },
      closeSlippageBps: CLOSE_BPS,
      liveTier,
      freeze,
      now,
    });
    p = new VenueProtections({ door, store, entryExits: exits, keys, keySeed, closeSlippageBps: CLOSE_BPS, liveTier, freeze, now });
  }

  beforeEach(async () => {
    ahead = 0;
    told = [];
    busDown = false;
    sim.setMark(ETH, a('3000'));
    sim.setIndex(ETH, a('3000'));
    await seedTestVenue(sim);
    door = doorOn(() => HttpUserVenue.connect({ baseUrl: url, timeoutMs: 5000 }));
    identity = 'basic';
    freeze = new MemoryFreezeRead();
    store = new InMemoryEngineProtectionStore();
    build();
  });

  async function long(size: string) {
    tickClock(1_000);
    const entryKey = `order:${owner}:${id('open')}`;
    const account = await door.account(owner);
    sim.deposit(account, 'USDC', a('100000'), `chain:protections:${id('d')}`);
    const lev = await door.prepare(person, {
      owner,
      signer: { role: 'owner', address: owner },
      intent: { kind: 'update_leverage', symbol: ETH, leverageBps: 50_000, marginMode: 'isolated' },
      actionKey: `leverage:${owner}:${id('lev')}`,
    });
    await send(lev);
    const fee = await door.prepare(person, {
      owner,
      signer: { role: 'owner', address: owner },
      intent: { kind: 'approve_builder_fee', builder: BUILDER, maxFeeBps: a('5') },
      actionKey: `builder-fee:${owner}:${id('fee')}`,
    });
    await send(fee);
    const opened = await door.prepare(person, {
      owner,
      signer: { role: 'owner', address: owner },
      intent: {
        kind: 'place_order',
        symbol: ETH,
        side: 'buy',
        type: 'market',
        amount: a(size),
        price: a('3100'),
        timeInForce: 'IOC',
        reduceOnly: false,
        clientOrderKey: entryKey,
        builderFee: null,
      },
    });
    expect((await send(opened)).outcome).toMatchObject({ definite: true, accepted: true });
    return entryKey;
  }

  async function flat() {
    tickClock(1_000);
    const account = await door.account(owner);
    const pos = (await sim.positions(account)).value.find((x) => x.symbol === ETH);
    if (!pos) return;
    const close = await door.prepare(person, {
      owner,
      signer: { role: 'owner', address: owner },
      intent: {
        kind: 'place_order',
        symbol: ETH,
        side: pos.side === 'long' ? 'sell' : 'buy',
        type: 'market',
        amount: pos.size,
        price: pos.side === 'long' ? a('2500') : a('3500'),
        timeInForce: 'IOC',
        reduceOnly: true,
        clientOrderKey: `order:${owner}:${id('flat')}`,
        builderFee: null,
      },
    });
    await send(close);
  }

  const base = (over: Record<string, unknown>) => ({
    owner,
    symbol: ETH,
    side: 'sell',
    quantity: '1',
    triggerSource: 'mark',
    clientOrderId: id('c'),
    ...over,
  });

  // Catches: a take profit limit sent at market or as IOC, or listed back without its limit; the kind maps to the venue's order fields in code no schema checks.
  it('#16156: a take profit at a limit rests on the venue as its trigger order, sent as a resting limit at the typed price, and is listed back with that price', async () => {
    await flat();
    await long('1');
    const made = await p.create(person, base({ kind: 'take_profit_limit', triggerPrice: '3100', limitPrice: '3095' }), REGION);
    if (made.restsOn !== 'venue') throw new Error('expected the venue');
    expect(made.prepared.intent).toMatchObject({
      kind: 'place_order',
      type: 'limit',
      price: a('3095'),
      timeInForce: 'GTC',
      reduceOnly: true,
      trigger: { role: 'take_profit', source: 'mark', price: a('3100') },
    });
    expect((await send(made)).outcome).toMatchObject({ accepted: true, order: { status: 'open' } });
    const listed = (await p.list(person, owner)).find((v) => v.actionKey === made.actionKey)!;
    expect(listed).toMatchObject({
      kind: 'take_profit_limit',
      role: 'take_profit',
      restsOn: 'venue',
      status: 'armed',
      triggerPrice: '3100',
      limitPrice: '3095',
    });
    expect(await refused(p.create(person, base({ kind: 'take_profit_limit', triggerPrice: '3100' }), REGION))).toMatchObject({
      code: 'trade.protection_request_invalid',
    });
    expect(
      await refused(p.create(person, base({ kind: 'take_profit_limit', triggerPrice: '2900', limitPrice: '2895' }), REGION)),
    ).toMatchObject({
      code: 'trade.protection_wrong_side',
    });
  });

  it('a trailing stop needs the agent permission, then runs on our engine; crossed, two workers send it once and it closes the position', async () => {
    await flat();
    await long('1');
    expect(await refused(p.create(person, base({ kind: 'trailing_stop', trailingDistance: '50' }), REGION))).toMatchObject({
      code: 'trade.protection_agent_unapproved',
      status: 409,
    });
    const approval = await p.prepareAgent(person, owner);
    expect((await send(approval)).outcome).toMatchObject({ accepted: true });
    expect(await p.agent(person, owner)).toMatchObject({ approved: true });
    const made = await p.create(person, base({ kind: 'trailing_stop', trailingDistance: '50' }), REGION);
    if (made.restsOn !== 'engine') throw new Error('expected the engine');
    expect(made.protection).toMatchObject({ restsOn: 'engine', label: ENGINE_LABEL, status: 'armed', currentTrigger: '2950' });
    sim.setMark(ETH, a('3100'));
    await p.tick();
    expect((await p.list(person, owner)).find((v) => v.id === made.protection.id)).toMatchObject({ currentTrigger: '3050' });
    sim.setMark(ETH, a('3040'));
    const other = new VenueProtections({
      door,
      store,
      entryExits: exits,
      keySeed: 'intafaced unit TEST protection seed',
      closeSlippageBps: CLOSE_BPS,
      liveTier,
      freeze,
      now: () => new Date(testNowMs),
    });
    const [x, y] = await Promise.all([p.tick(), other.tick()]);
    expect(x.fired + y.fired).toBe(1);
    const done = (await p.list(person, owner)).find((v) => v.id === made.protection.id)!;
    expect(done).toMatchObject({ status: 'filled' });
    const account = await door.account(owner);
    const cloid = venueClientOrderId(account.venueId, `protection:fire:${owner}:${made.protection.clientOrderId}`);
    expect((await sim.fills(account, new Date(0))).value.filter((f) => f.venueClientOrderId === cloid)).toHaveLength(1);
    expect((await sim.positions(account)).value.find((x2) => x2.symbol === ETH)).toBeUndefined();
    await p.tick();
    expect((await sim.fills(account, new Date(0))).value.filter((f) => f.venueClientOrderId === cloid)).toHaveLength(1);
  });

  describe('#13399: an engine stop protects the position it was set on, never the next one', () => {
    const position = async () => (await sim.positions(await door.account(owner))).value.find((x) => x.symbol === ETH);
    async function trailing(distance: string) {
      await flat();
      await long('1');
      await send(await p.prepareAgent(person, owner)).catch(() => undefined);
      const made = await p.create(person, base({ kind: 'trailing_stop', trailingDistance: distance }), REGION);
      if (made.restsOn !== 'engine') throw new Error('expected the engine');
      return made.protection;
    }

    it('a long with a trailing stop is closed and a new long opened before the next pass: the price falls past the old trigger and the new long stays open', async () => {
      const old = await trailing('50');
      expect(old).toMatchObject({ status: 'armed', currentTrigger: '2950' });
      await flat();
      await long('1');
      sim.setMark(ETH, a('2900'));
      expect(await p.tick()).toEqual({ fired: 0 });
      expect(await position()).toMatchObject({ side: 'long', size: a('1') });
      expect(await store.get(USER, old.id)).toMatchObject({ status: 'cancelled', cancelReason: 'position_closed' });
      expect((await p.list(person, owner)).find((v) => v.id === old.id)).toMatchObject({ status: 'cancelled' });
      await p.tick();
      expect(await position()).toMatchObject({ side: 'long', size: a('1') });
    });

    it("an opening fill the venue stamps after the stop's own clock is the position the stop was set on, never a close", () => {
      const armed = new Date('2026-12-04T15:54:04.000Z');
      const fill = (side: 'buy' | 'sell', amount: string, ms: number) =>
        ({ symbol: ETH, side, amount: a(amount), filledAt: new Date(armed.getTime() + ms) }) as UserVenueFill;
      const row = { symbol: ETH, side: 'sell' as const, createdAt: armed };
      const held = (fills: UserVenueFill[] | null, size = '1') => ({ signed: new Map([[ETH, a(size)]]), fills });
      expect(positionEnded(row, held([fill('buy', '1', 5)]))).toBe(false);
      expect(positionEnded(row, held([fill('buy', '1', 5), fill('buy', '1', 9)], '2'))).toBe(false);
      expect(positionEnded(row, held([fill('sell', '1', 5), fill('buy', '1', 9)]))).toBe(true);
      expect(positionEnded(row, held([fill('sell', '2', 5), fill('buy', '2', 9)]))).toBe(true);
      expect(positionEnded(row, held(null))).toBe(false);
      expect(positionEnded(row, { signed: new Map(), fills: null })).toBe(true);
      expect(positionEnded(row, { signed: new Map([[ETH, -a('1')]]), fills: [] })).toBe(true);
    });

    it("a venue whose fills can't be read never holds back a stop whose price has crossed", async () => {
      const stop = await trailing('50');
      const fills = vi.spyOn(sim, 'fills').mockRejectedValue(new Error('TEST: the fills read is down'));
      try {
        sim.setMark(ETH, a('2940'));
        await p.tick();
        expect(fills).toHaveBeenCalled();
      } finally {
        fills.mockRestore();
      }
      expect((await store.get(USER, stop.id))!.status).toBe('fired');
      expect(await position()).toBeUndefined();
    });
  });

  it("our engine sends an order only on the person's level as identity holds it now, never one of its own", async () => {
    await flat();
    await long('1');
    await send(await p.prepareAgent(person, owner)).catch(() => undefined);
    const below = { ...person, tier: 'none' } as Principal;
    await expect(p.create(below, base({ kind: 'trailing_stop', trailingDistance: '20' }), REGION)).rejects.toMatchObject({
      code: 'tier.insufficient',
    });
    expect(store.rows.size).toBe(0);
    const account = await door.account(owner);
    const fills = async () => (await sim.fills(account, new Date(0))).value.length;
    const first = await p.create(person, base({ kind: 'stop_market', triggerSource: 'index', triggerPrice: '2900' }), REGION);
    if (first.restsOn !== 'engine') throw new Error('expected the engine');
    const before = await fills();
    identity = 'unreadable';
    sim.setIndex(ETH, a('2890'));
    await p.tick();
    expect((await store.get(USER, first.protection.id))!.status).toBe('firing');
    expect((await p.list(person, owner)).find((v) => v.id === first.protection.id)).toMatchObject({
      status: 'triggered',
      failure: 'our engine could not send the closing order (TEST: identity is down); it tries again on every pass',
    });
    expect(await fills()).toBe(before);
    identity = 'none';
    await p.tick();
    const failed = (await store.get(USER, first.protection.id))!;
    expect(failed.status).toBe('failed');
    expect(failed.failure).toMatch(/^your verification level no longer allows an order/);
    expect(await fills()).toBe(before);
    expect((await sim.positions(account)).value.find((x) => x.symbol === ETH)).toMatchObject({ size: a('1') });
    identity = 'basic';
    sim.setIndex(ETH, a('3000'));
    const second = await p.create(person, base({ kind: 'stop_market', triggerSource: 'index', triggerPrice: '2900' }), REGION);
    if (second.restsOn !== 'engine') throw new Error('expected the engine');
    sim.setIndex(ETH, a('2890'));
    await p.tick();
    expect((await store.get(USER, second.protection.id))!.status).toBe('fired');
  });

  it("a frozen account, a freeze that can't be read, or a region where trading has closed: our engine sends nothing", async () => {
    await flat();
    await long('1');
    await send(await p.prepareAgent(person, owner)).catch(() => undefined);
    const account = await door.account(owner);
    const fills = async () => (await sim.fills(account, new Date(0))).value.length;
    const before = await fills();
    const stop = await p.create(person, base({ kind: 'stop_market', triggerSource: 'index', triggerPrice: '2900' }), REGION);
    if (stop.restsOn !== 'engine') throw new Error('expected the engine');
    freeze.down = true;
    sim.setIndex(ETH, a('2890'));
    await p.tick();
    expect((await store.get(USER, stop.protection.id))!.status).toBe('firing');
    expect(await fills()).toBe(before);
    freeze.down = false;
    freeze.frozenUsers.add(USER);
    await p.tick();
    expect(await store.get(USER, stop.protection.id)).toMatchObject({
      status: 'failed',
      failure: 'your account is frozen, so our engine sent no order and nothing was closed',
    });
    expect(await fills()).toBe(before);
    expect((await p.list(person, owner)).find((x) => x.id === stop.protection.id)).toMatchObject({
      status: 'failed',
      failure: 'your account is frozen, so our engine sent no order and nothing was closed',
    });
    const spy = vi.spyOn(door, 'orderByKey').mockRejectedValueOnce(new Error('TEST: the order store is down'));
    await expect(p.list(person, owner)).rejects.toThrow('TEST: the order store is down');
    spy.mockRestore();
    freeze.frozenUsers.clear();
    sim.setIndex(ETH, a('3000'));
    const closed = await p.create(person, base({ kind: 'stop_market', triggerSource: 'index', triggerPrice: '2900' }), 'KP');
    if (closed.restsOn !== 'engine') throw new Error('expected the engine');
    sim.setIndex(ETH, a('2890'));
    await p.tick();
    const failed = (await store.get(USER, closed.protection.id))!;
    expect(failed.status).toBe('failed');
    expect(failed.failure).toMatch(/^trading is no longer allowed for this account/);
    expect((await p.list(person, owner)).find((x) => x.id === closed.protection.id)).toMatchObject({ status: 'failed' });
    expect(await fills()).toBe(before);
    expect((await sim.positions(account)).value.find((x) => x.symbol === ETH)).toMatchObject({ size: a('1') });
  });

  it('with the close tolerance blank, no stop is armed and no reduce-only close is prepared: refused by name', async () => {
    await flat();
    await long('1');
    const blank = new VenueProtections({
      door,
      store,
      entryExits: exits,
      keySeed: 'intafaced unit TEST protection seed',
      closeSlippageBps: null,
      liveTier,
      freeze,
      now: () => new Date(testNowMs),
    });
    await expect(blank.create(person, base({ kind: 'stop_loss', triggerPrice: '2900' }), REGION)).rejects.toMatchObject({
      code: 'trade.close_slippage_unset',
    });
    expect(store.rows.size).toBe(0);
    const blankDoor = new UserVenueDoor({
      connect: () => HttpUserVenue.connect({ baseUrl: url, timeoutMs: 5000 }),
      appEnv: 'test',
      store: new InMemoryPreparedActionStore(),
      stepUp: { check: async () => ({ ok: true }) } as never,
      builder: { address: BUILDER, feeBps: a('1') },
      listings: new StoreVenueRoutingGate(listedTestStore([ETH])),
      slippageCapBps: 50,
      closeSlippageBps: null,
      ordersPageMax: 100,
      now: () => new Date(testNowMs),
    } as never);
    expect(await blankDoor.status()).toMatchObject({ closeSlippageBps: null });
    expect(await door.status()).toMatchObject({ closeSlippageBps: CLOSE_BPS });
    for (const type of ['market', 'limit'] as const) {
      await expect(
        blankDoor.prepare(person, {
          owner,
          signer: { role: 'owner', address: owner },
          intent: {
            kind: 'place_order',
            symbol: ETH,
            side: 'sell',
            type,
            amount: a('1'),
            price: a('2700'),
            timeInForce: 'IOC',
            reduceOnly: true,
            clientOrderKey: `order:${owner}:${id('blank')}`,
            builderFee: null,
          },
        }),
      ).rejects.toMatchObject({ code: 'trade.close_slippage_unset' });
    }
    await flat();
  });

  it('#13878: where the venue moves none in place, a dragged take profit is placed anew beside it, then the old one cancelled; a refused placement leaves the old one', async () => {
    sim.declareMovesTriggersInPlace(false);
    door = doorOn(() => HttpUserVenue.connect({ baseUrl: url, timeoutMs: 5000 }));
    build();
    await flat();
    await long('1');
    const account = await door.account(owner);
    const tp = await p.create(person, base({ kind: 'take_profit', triggerPrice: '3100' }), REGION);
    const sl = await p.create(person, base({ kind: 'stop_loss', triggerPrice: '2900' }), REGION);
    if (tp.restsOn !== 'venue' || sl.restsOn !== 'venue') throw new Error('expected the venue');
    for (const made of [tp, sl]) expect((await send(made)).outcome).toMatchObject({ accepted: true });
    const tpId = tp.prepared.venueClientOrderId!;
    const slId = sl.prepared.venueClientOrderId!;
    const waiting = async (role: 'take_profit' | 'stop_loss') =>
      (await sim.openOrders(account)).value
        .filter((o) => o.symbol === ETH && o.trigger?.role === role && o.trigger.state === 'waiting')
        .map((o) => [o.venueClientOrderId, o.trigger!.price]);
    try {
      const placed = await p.move(person, { owner, symbol: ETH, venueClientOrderId: tpId, triggerPrice: '3150' });
      expect(placed).toMatchObject({ does: 'place', next: 'call_again', role: 'take_profit', from: '3100', triggerPrice: '3150' });
      expect(triggerMoveAnswerSchema.safeParse(encodeVenueWire(placed)).success).toBe(true);
      expect(placed.prepared.intent).toMatchObject({
        kind: 'place_order',
        side: 'sell',
        type: 'market',
        amount: a('1'),
        reduceOnly: true,
        trigger: { price: a('3150'), source: 'mark', role: 'take_profit' },
        clientOrderKey: `trigger-move:${owner}:${tpId.toLowerCase()}:3150`,
      });
      expect((await p.move(person, { owner, symbol: ETH, venueClientOrderId: tpId, triggerPrice: '3150' })).actionKey).toBe(
        placed.actionKey,
      );
      expect((await send(placed)).outcome).toMatchObject({ definite: true, accepted: true });
      const newId = placed.prepared.venueClientOrderId!;
      expect(await waiting('take_profit')).toEqual([
        [tpId, a('3100')],
        [newId, a('3150')],
      ]);
      const cancel = await p.move(person, { owner, symbol: ETH, venueClientOrderId: tpId, triggerPrice: '3150' });
      expect(cancel).toMatchObject({ does: 'cancel', next: 'done' });
      expect(cancel.prepared.intent).toMatchObject({ kind: 'cancel_order', symbol: ETH });
      expect((await send(cancel)).outcome).toMatchObject({ definite: true, accepted: true });
      expect(await waiting('take_profit')).toEqual([[newId, a('3150')]]);
      expect(await waiting('stop_loss')).toEqual([[slId, a('2900')]]);

      const refuse = (reason: string | null) =>
        fetch(`${url}/test/account-switches`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(encodeVenueWire({ owner, refuseTriggerMoves: reason })),
        });
      expect((await refuse('TEST: the venue refuses this change')).status).toBe(200);
      const tried = await p.move(person, { owner, symbol: ETH, venueClientOrderId: slId, triggerPrice: '2950' });
      expect(tried).toMatchObject({ does: 'place', next: 'call_again' });
      expect((await send(tried)).outcome).toMatchObject({ definite: true, accepted: false });
      expect(await waiting('stop_loss')).toEqual([[slId, a('2900')]]);
      expect((await refuse(null)).status).toBe(200);
      const again = await p.move(person, { owner, symbol: ETH, venueClientOrderId: slId, triggerPrice: '2950' });
      expect(again).toMatchObject({ does: 'place', next: 'call_again' });
      expect(again.actionKey).not.toBe(tried.actionKey);
      expect(again.prepared.venueClientOrderId).toBe(tried.prepared.venueClientOrderId);
    } finally {
      sim.declareMovesTriggersInPlace(true);
      await flat();
    }
  });

  // Catches: a move whose second step was refused leaving two stops that no later move can clear, or a move back to a price whose order is gone cancelling the one that still rests; only the venue's orders after each signed step show either.
  it('a move left halfway is finished by the next move of either order, with one order at the end and never none on the way', async () => {
    sim.declareMovesTriggersInPlace(false);
    door = doorOn(() => HttpUserVenue.connect({ baseUrl: url, timeoutMs: 5000 }));
    build();
    const account = await door.account(owner);
    try {
      for (const [kind, role, prices] of [
        ['stop_loss', 'stop_loss', ['2900', '2950', '2925', '2930', '2940']],
        ['stop_limit', 'stop_loss', ['2900', '2950', '2925', '2930', '2940']],
        ['take_profit', 'take_profit', ['3100', '3150', '3125', '3130', '3140']],
      ] as const) {
        await flat();
        await long('1');
        const waiting = async () =>
          (await sim.openOrders(account)).value
            .filter((o) => o.symbol === ETH && o.trigger?.state === 'waiting')
            .map((o) => ({ id: o.venueClientOrderId!, at: formatAmount(o.trigger!.price), role: o.trigger!.role }));
        const at = async () => (await waiting()).map((o) => o.at).sort();
        const idAt = async (price: string) => (await waiting()).find((o) => o.at === price)!.id;
        const step = async (venueClientOrderId: string, triggerPrice: string) => {
          const asked = await p.move(person, { owner, symbol: ETH, venueClientOrderId, triggerPrice });
          expect(triggerMoveAnswerSchema.safeParse(encodeVenueWire(asked)).success).toBe(true);
          expect((await send(asked)).outcome).toMatchObject({ definite: true, accepted: true });
          return { does: asked.does, next: asked.next, rest: await at() };
        };
        const [first, second, third, fourth, fifth] = prices;
        const limit = kind === 'stop_limit' ? { limitPrice: '2890' } : {};
        const made = await p.create(person, base({ kind, triggerPrice: first, ...limit }), REGION);
        expect((await send(made as never)).outcome).toMatchObject({ accepted: true });

        const old = await idAt(first);
        expect(await step(old, second)).toEqual({ does: 'place', next: 'call_again', rest: [first, second].sort() });
        const halfway = await idAt(second);
        expect([await step(halfway, third), await step(halfway, third), await step(halfway, third)]).toEqual([
          { does: 'cancel', next: 'call_again', rest: [second] },
          { does: 'place', next: 'call_again', rest: [second, third].sort() },
          { does: 'cancel', next: 'done', rest: [third] },
        ]);

        const kept = await idAt(third);
        expect((await step(kept, fourth)).rest).toEqual([third, fourth].sort());
        expect([await step(kept, fifth), await step(kept, fifth)]).toEqual([
          { does: 'cancel', next: 'call_again', rest: [third] },
          { does: 'place', next: 'call_again', rest: [third, fifth].sort() },
        ]);
        expect([await step(kept, fourth), await step(kept, fourth), await step(kept, fourth)]).toEqual([
          { does: 'cancel', next: 'call_again', rest: [third] },
          { does: 'place', next: 'call_again', rest: [third, fourth].sort() },
          { does: 'cancel', next: 'done', rest: [fourth] },
        ]);
        expect((await waiting()).map((o) => o.role)).toEqual([role]);
        const last = (await p.list(person, owner)).find((v) => v.status === 'armed')!;
        const off = await door.prepare(person, {
          owner,
          signer: { role: 'owner', address: owner },
          intent: { kind: 'cancel_order', symbol: ETH, clientOrderKey: last.actionKey! },
          removesStop: true,
        });
        expect((await send(off)).outcome).toMatchObject({ accepted: true });
        expect(await waiting()).toEqual([]);
      }
    } finally {
      sim.declareMovesTriggersInPlace(true);
      await flat();
    }
  });

  describe('#12956: a fired stop whose first send got no answer', () => {
    let plan: ('lose' | 'land_then_lose' | 'down')[] = [];
    let sent: PreparedVenueAction[] = [];
    let lanes: (string | null)[] = [];
    const isClose = (prepared: PreparedVenueAction) =>
      prepared.intent.kind === 'place_order' && prepared.intent.clientOrderKey.startsWith('protection:fire:');

    async function lossy(): Promise<UserVenue> {
      const inner = await HttpUserVenue.connect({ baseUrl: url, timeoutMs: 5000 });
      return new Proxy(inner, {
        get(target, prop) {
          const v = Reflect.get(target, prop, target) as unknown;
          if (prop !== 'submit') return typeof v === 'function' ? (v as (...args: unknown[]) => unknown).bind(target) : v;
          return async (prepared: PreparedVenueAction, signature: Parameters<HttpUserVenue['submit']>[1]) => {
            if (!isClose(prepared) || prepared.intent.kind !== 'place_order') return target.submit(prepared, signature);
            sent.push(prepared);
            lanes.push(requestLane());
            const step = plan.shift();
            if (step === 'lose') return { definite: false as const, reason: 'timeout' as const };
            if (step === 'down')
              throw new VenueRefusalError({ venueId: target.venue.id, code: 'venue_down', detail: 'TEST: the venue could not be asked' });
            if (step === 'land_then_lose') {
              await target.submit(prepared, signature);
              return { definite: false as const, reason: 'connection_lost' as const };
            }
            const market = (await target.markets(prepared.account)).value.find((m) => m.symbol === ETH)!;
            if (market.mark.known && prepared.intent.side === 'sell' && prepared.intent.price > market.mark.value)
              return {
                definite: true as const,
                accepted: false as const,
                refusal: {
                  venueId: target.venue.id,
                  code: 'venue_rejected' as const,
                  detail: 'Order could not immediately match against any resting orders.',
                },
                asOf: new Date(testNowMs),
              };
            return target.submit(prepared, signature);
          };
        },
      });
    }

    beforeEach(() => {
      plan = [];
      sent = [];
      lanes = [];
      door = doorOn(lossy);
      build('intafaced unit TEST protection seed #12956');
    });

    async function crossedStop() {
      await flat();
      await long('1');
      await send(await p.prepareAgent(person, owner)).catch(() => undefined);
      const made = await p.create(person, base({ kind: 'stop_market', triggerSource: 'index', triggerPrice: '2900' }), REGION);
      if (made.restsOn !== 'engine') throw new Error('expected the engine');
      sim.setMark(ETH, a('2800'));
      sim.setIndex(ETH, a('2890'));
      await p.tick();
      return made.protection;
    }

    const ourFills = async () => {
      const account = await door.account(owner);
      const ours = new Set(sent.map((x) => x.venueClientOrderId));
      return (await sim.fills(account, new Date(0))).value.filter((f) => ours.has(f.venueClientOrderId));
    };
    const position = async () => (await sim.positions(await door.account(owner))).value.find((x) => x.symbol === ETH);

    // Catches: a triggered stop written off as failed because the venue could not be asked for a moment, so the position stays open with no stop; "venue_down" and a real refusal are one error class, so types pass.
    it('a closing order that could not be sent, because the venue could not be asked, leaves the stop firing, and the next pass closes the position once', async () => {
      plan = ['down'];
      const stop = await crossedStop();
      expect(sent).toHaveLength(1);
      expect(await store.get(USER, stop.id)).toMatchObject({ status: 'firing' });
      expect((await p.list(person, owner)).find((v) => v.id === stop.id)).toMatchObject({
        status: 'triggered',
        failure: expect.stringMatching(/could not send the closing order .* it tries again on every pass$/),
      });
      expect(await position()).toMatchObject({ size: a('1') });
      await p.tick();
      await p.tick();
      expect(sent).toHaveLength(2);
      expect(lanes).toEqual(['order', 'order']);
      expect(sent[1]!.digest).toBe(sent[0]!.digest);
      expect(await store.get(USER, stop.id)).toMatchObject({ status: 'fired', failure: null });
      expect(await position()).toBeUndefined();
      expect(await ourFills()).toHaveLength(1);
    });

    it('a mark past the stored worst price: the stored order is refused, then one fresh order from the new mark closes the position', async () => {
      plan = ['lose'];
      const stop = await crossedStop();
      expect((await store.get(USER, stop.id))!.status).toBe('firing');
      sim.setMark(ETH, a('2400'));
      sim.setIndex(ETH, a('2390'));
      await p.tick();
      expect(sent).toHaveLength(3);
      expect(sent[1]!.digest).toBe(sent[0]!.digest);
      expect(sent[2]!.intent).toMatchObject({ side: 'sell', reduceOnly: true, price: a('2160') });
      expect(sent[2]!.venueClientOrderId).not.toBe(sent[0]!.venueClientOrderId);
      expect(await store.get(USER, stop.id)).toMatchObject({ status: 'fired', failure: null });
      expect(await position()).toBeUndefined();
      expect(await ourFills()).toHaveLength(1);
      expect((await p.list(person, owner)).find((v) => v.id === stop.id)).toMatchObject({
        status: 'filled',
        venueClientOrderId: sent[2]!.venueClientOrderId,
      });
      await p.tick();
      expect(sent).toHaveLength(3);
    });

    it('a first order that did land after all is read back, never sent again, and the stop is fired', async () => {
      plan = ['land_then_lose'];
      const stop = await crossedStop();
      expect(sent).toHaveLength(1);
      expect(await position()).toBeUndefined();
      expect((await store.get(USER, stop.id))!.status).toBe('firing');
      sim.setMark(ETH, a('2600'));
      await p.tick();
      expect(sent).toHaveLength(1);
      expect(await store.get(USER, stop.id)).toMatchObject({ status: 'fired' });
      expect(await ourFills()).toHaveLength(1);
    });
  });

  async function likeHyperliquid(): Promise<UserVenue> {
    const venue = await HttpUserVenue.connect({ baseUrl: url, timeoutMs: 5000 });
    return new Proxy(venue, {
      get(target, key) {
        if (key === 'markets')
          return async (account: Parameters<UserVenue['markets']>[0]) => {
            const read = await target.markets(account);
            return { ...read, value: read.value.map((m) => ({ ...m, attachedExits: false })) };
          };
        if (key === 'prepare')
          return async (...args: Parameters<UserVenue['prepare']>) => {
            const intent = args[2];
            if (intent.kind === 'place_order' && intent.parentClientOrderKey)
              throw new VenueRefusalError({
                venueId: target.venue.id,
                code: 'not_offered',
                detail: 'an order attached to an entry is not offered on this venue yet',
              });
            return target.prepare(...args);
          };
        const value = Reflect.get(target, key, target) as unknown;
        return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
      },
    });
  }

  let watched: ReturnType<typeof watchedVenue>;
  function onVenueLikeHyperliquid(keySeed?: string) {
    watched = watchedVenue(likeHyperliquid);
    door = doorOn(watched.connect);
    build(keySeed);
  }

  describe('an entry that still rests, on a venue that links no exits to it', () => {
    const other = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade protections seller'))).address.toLowerCase();

    async function restWithExits(exitsAt = { stop_loss: '2850', take_profit: '3200' }) {
      const entry = `order:${owner}:${id('rest')}`;
      resting = entry;
      const placed = await door.prepare(person, {
        owner,
        signer: { role: 'owner', address: owner },
        intent: {
          kind: 'place_order',
          symbol: ETH,
          side: 'buy',
          type: 'limit',
          amount: a('0.8'),
          price: a('3000'),
          timeInForce: 'GTC',
          reduceOnly: false,
          clientOrderKey: entry,
          builderFee: null,
        },
      });
      expect((await send(placed)).outcome).toMatchObject({ accepted: true, order: { status: 'open' } });
      for (const kind of ['stop_loss', 'take_profit'] as const)
        expect(await p.create(person, base({ kind, triggerPrice: exitsAt[kind], quantity: '0.8', attachTo: entry }), REGION)).toMatchObject(
          { restsOn: 'entry' },
        );
      return entry;
    }

    async function fill(size: string) {
      const account = { ...(await door.account(owner)), owner: other };
      const signer = { role: 'owner' as const, address: other };
      const sold = sim.testApplyUnsigned(account, signer, {
        kind: 'place_order',
        symbol: ETH,
        side: 'sell',
        type: 'limit',
        amount: a(size),
        price: a('3000'),
        timeInForce: 'IOC',
        reduceOnly: false,
        clientOrderKey: `order:${other}:${id('sell')}`,
        builderFee: null,
      });
      expect(sold).toMatchObject({ accepted: true, order: { status: 'filled' } });
    }

    async function pass() {
      ahead += 60_000;
      await exits.tick();
    }
    const armed = async () =>
      (await p.list(person, owner))
        .filter((v) => v.status === 'armed')
        .map((v) => [v.kind, v.triggerPrice, v.quantity])
        .sort();
    const approve = async () => send(await p.prepareAgent(person, owner));

    let resting = '';
    beforeEach(async () => {
      onVenueLikeHyperliquid(id('intafaced unit TEST entry exits seed'));
      await flat();
      const account = { ...(await door.account(owner)), owner: other };
      sim.deposit(account, 'USDC', a('100000'), `chain:protections:${id('d')}`);
      sim.testApplyUnsigned(
        account,
        { role: 'owner', address: other },
        { kind: 'update_leverage', symbol: ETH, leverageBps: 50_000, marginMode: 'isolated' },
      );
      await long('0.1');
      await flat();
    });
    afterEach(async () => {
      sim.testApplyUnsigned(
        await door.account(owner),
        { role: 'owner', address: owner },
        { kind: 'cancel_order', symbol: ETH, clientOrderKey: resting },
      );
      await flat();
    });

    it('a worker that stops after sending a part, before it recorded anything, does not send that part again', async () => {
      await restWithExits();
      await approve();
      await fill('0.5');
      const crash = vi.spyOn(exitStore, 'setUnprotected').mockImplementation(async (_id, amount) => {
        if (amount === 0n) throw new Error('TEST: the worker stopped here');
      });
      await pass();
      await pass();
      crash.mockRestore();
      await pass();
      expect((await armed()).map(([kind, , size]) => [kind, size])).toEqual([
        ['stop_loss', '0.5'],
        ['take_profit', '0.5'],
      ]);
    });

    describe('#16490: the mark is already past the stop or target when the entry fills', () => {
      type Step = 'land_then_lose' | 'refuse' | 'half';
      let plan: Step[] = [];
      let closes: { amount: string; reduceOnly: boolean }[] = [];
      const size = async () =>
        formatAmount((await (await door.venue()).positions(await door.account(owner))).value.find((x) => x.symbol === ETH)?.size ?? a('0'));

      beforeEach(() => {
        plan = [];
        closes = [];
        const inner = door;
        const connect = async () => {
          const venue = await inner.venue();
          return new Proxy(venue, {
            get(target, prop) {
              const v = Reflect.get(target, prop, target) as unknown;
              if (prop !== 'submit') return typeof v === 'function' ? (v as (...args: unknown[]) => unknown).bind(target) : v;
              return async (prepared: PreparedVenueAction, signature: Parameters<UserVenue['submit']>[1]) => {
                const { intent } = prepared;
                if (intent.kind !== 'place_order' || !intent.clientOrderKey.startsWith('protection:') || intent.trigger)
                  return target.submit(prepared, signature);
                closes.push({ amount: formatAmount(intent.amount), reduceOnly: intent.reduceOnly });
                const step = plan.shift();
                if (step === 'refuse')
                  return {
                    definite: true as const,
                    accepted: false as const,
                    refusal: { venueId: target.venue.id, code: 'venue_rejected' as const, detail: 'TEST: no match' },
                    asOf: new Date(testNowMs),
                  };
                if (step === 'half') {
                  const half = intent.amount / 2n;
                  sim.testApplyUnsigned(
                    prepared.account,
                    { role: 'owner', address: owner },
                    { ...intent, amount: half, clientOrderKey: `order:${owner}:${id('half')}` },
                  );
                  const order = {
                    venueOrderId: 'half',
                    venueClientOrderId: prepared.venueClientOrderId,
                    symbol: intent.symbol,
                    side: intent.side,
                    type: intent.type,
                    timeInForce: intent.timeInForce,
                    price: intent.price,
                    amount: intent.amount,
                    filled: half,
                    remaining: intent.amount - half,
                    averagePrice: intent.price,
                    status: 'canceled' as const,
                    locked: a('0'),
                    lockedAsset: 'USDC',
                    reduceOnly: true,
                  };
                  return { definite: true as const, accepted: true as const, venueRef: 'half', order, asOf: new Date(testNowMs) };
                }
                const answer = await target.submit(prepared, signature);
                return step === 'land_then_lose' ? { definite: false as const, reason: 'connection_lost' as const } : answer;
              };
            },
          });
        };
        door = doorOn(connect);
        build(id('intafaced unit TEST passed exits seed'));
      });

      it('closes the part that filled once, reduce-only', async () => {
        await restWithExits();
        await approve();
        await fill('0.5');
        sim.setMark(ETH, a('2840'));
        for (let i = 0; i < 3; i += 1) await pass();
        expect(closes).toEqual([{ amount: '0.5', reduceOnly: true }]);
        expect(await size()).toBe('0');
        expect([...exitStore.rows.values()].map((r) => [r.kind, r.status])).toEqual([
          ['stop_loss', 'set'],
          ['take_profit', 'cancelled'],
        ]);
        expect(told).toEqual([]);
      });

      it('a close whose answer was lost is not sent as a second order', async () => {
        await restWithExits();
        await long('0.4');
        await approve();
        await fill('0.5');
        sim.setMark(ETH, a('2840'));
        plan = ['land_then_lose'];
        for (let i = 0; i < 3; i += 1) await pass();
        expect(await size()).toBe('0.4');
        expect(
          (await door.storedByPrefix(person, `protection:${owner}:stop_loss:`)).filter((x) => x.businessKey.includes(':1:')),
        ).toHaveLength(1);
        expect((await door.storedByPrefix(person, `protection:${owner}:stop_loss:`)).some((x) => x.businessKey.includes(':2:'))).toBe(
          false,
        );
      });

      it('a close the book only half fills closes the rest, and nothing beyond it', async () => {
        await restWithExits();
        await long('0.4');
        await approve();
        await fill('0.5');
        sim.setMark(ETH, a('2840'));
        plan = ['half'];
        for (let i = 0; i < 4; i += 1) await pass();
        expect(closes.map((c) => c.amount)).toEqual(['0.5', '0.25']);
        expect(await size()).toBe('0.4');
        expect(await armed()).toEqual([]);
      });
    });

    it('a frozen account gets no order from our engine', async () => {
      await restWithExits();
      await approve();
      await fill('0.5');
      freeze.frozenUsers.add(USER);
      await pass();
      expect(await armed()).toEqual([]);
      expect((await exits.list(person, owner)).exits.map((e) => e.status)).toEqual(['failed', 'failed']);
    });
  });
});
