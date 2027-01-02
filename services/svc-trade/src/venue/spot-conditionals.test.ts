import { AsyncLocalStorage } from 'node:async_hooks';
import type http from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it, afterEach, vi } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import { formatAmount, mul, parseAmount } from '@intafaced/ledger-client/money';
import {
  VenueRefusalError,
  type PlaceUserOrderIntent,
  type PreparedVenueAction,
  type UserVenueAccount,
  type VenueRefusalCode,
} from '@intafaced/venue-contracts';
import { startTestVenueServer, type TestVenueSimulator } from '@intafaced/venue-sim';
import { PracticeStore, PracticeVenue, type ListedCoin } from '@intafaced/venue-practice';
import { HttpUserVenue } from './http-user-venue.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { MemoryFreezeRead } from '../quant/live-run/ports.js';
import { InMemorySpotConditionalStore } from './spot-conditional-store.js';
import { VenueSpotConditionals } from './spot-conditionals.js';
import { spotKeys } from './spot-keys.js';
import { MemoryTradingRestrictionRead } from './trading-restriction.js';
import { UserVenueDoor } from './user-venue-door.js';
import { MemoryVenueListingStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
import { applyUnsigned, askDirectly, seedTestVenueUnsigned, SignedHere } from './venue-without-wait.testkit.js';
import { watchedVenue } from './watched-venue.test-harness.js';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const a = parseAmount;
const USER = '11111111-1111-4111-8111-11111111c508';
const person = {
  sub: USER,
  userId: USER,
  sid: '33333333-3333-4333-8333-3333333333c8',
  scopes: ['trade:read', 'trade:write'],
  tier: 'basic',
  mfa: false,
  expiresAt: new Date(TEST_NOW_MS + 600_000),
} as Principal;
const wallet = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade spot conditionals')));
const owner = wallet.address.toLowerCase();
const BUILDER = '0x00000000000000000000000000000000000000b3';
const REGION = 'DE';
const SEED = 'intafaced unit TEST spot conditional seed';
const trader = (name: string) =>
  privateKeyToAccount(keccak256(toHex(`intafaced TEST spot conditional trader ${name}`))).address.toLowerCase();
const signedHere = new SignedHere();

describe('conditional spot orders on the venue (J-cex-spot-08)', { timeout: 60_000 }, () => {
  let server: http.Server;
  let sim: TestVenueSimulator;
  let url: string;
  let venueId: string;
  beforeAll(async () => {
    ({ server, sim, url } = await startTestVenueServer({
      host: '127.0.0.1',
      port: 0,
      appEnv: 'test',
      chainId: 84532,
      cancelsPerAction: 10,
    }));
    await seedTestVenueUnsigned(sim);
    venueId = ((await (await askDirectly(server)(`${url}/venue`)).json()) as { venue: { id: string } }).venue.id;
  });
  afterAll(
    () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  );

  let door: UserVenueDoor;
  let watched: ReturnType<typeof watchedVenue>;
  let actions: InMemoryPreparedActionStore;
  let listings: MemoryVenueListingStore;
  let store: InMemorySpotConditionalStore;
  let s: VenueSpotConditionals;
  let freeze: MemoryFreezeRead;
  let gates: MemoryTradingRestrictionRead;
  let n = 0;
  let doorAhead = 0;
  let engineAhead = 0;
  const id = (tag: string) => `${tag}-${(n += 1)}`;
  let SYM = '';
  let BASE = '';
  /** What the inbox keeps: the same message under the same key is one. */
  let inbox = new Map<string, string>();
  const told = { [Symbol.iterator]: () => inbox.values() };
  let busDown = false;
  const engine = () =>
    new VenueSpotConditionals({
      door,
      store,
      keySeed: SEED,
      liveTier: async () => 'basic',
      freeze,
      notices: {
        uncovered: async ({ key, symbol, triggerPrice, amount }) => {
          if (busDown) throw new Error('TEST: the bus is down');
          if (!inbox.has(key))
            inbox.set(
              key,
              `${key.split(':').at(-1)}: ${formatAmount(amount)} ${symbol.slice(BASE.length)} at ${formatAmount(triggerPrice)}`,
            );
        },
      },
      now: () => new Date(TEST_NOW_MS + engineAhead),
    });

  const account = (who = owner): UserVenueAccount => ({ venueId, owner: who, subAccount: null });
  const balance = async (asset: string, who = owner) =>
    (await sim.balances(account(who))).value.find((b) => b.asset === asset) ?? { free: a('0'), locked: a('0') };
  const order = async (key: string) => (await door.orderByKey(person, key)).order;
  const fillsOf = async (cloid: string | null) =>
    (await sim.fills(account(), new Date(0))).value.filter((x) => x.venueClientOrderId === cloid);

  async function signAndSend(prepared: { actionKey: string; prepared: PreparedVenueAction }) {
    return door.submit(person, prepared.actionKey, await signedHere.sign(wallet, prepared.prepared));
  }

  /** What other people do at the venue is only the market these orders stand in. */
  async function outside(who: string, intent: Omit<PlaceUserOrderIntent, 'kind' | 'builderFee' | 'reduceOnly' | 'clientOrderKey'>) {
    return applyUnsigned(sim, account(who), {
      kind: 'place_order',
      reduceOnly: false,
      builderFee: null,
      clientOrderKey: `order:${who}:${id('o')}`,
      ...intent,
    });
  }

  const seller = trader('seller');
  const buyer = trader('buyer');
  async function printAt(price: string) {
    await outside(seller, { symbol: SYM, side: 'sell', type: 'limit', amount: a('0.1'), price: a(price), timeInForce: 'GTC' });
    await outside(buyer, { symbol: SYM, side: 'buy', type: 'limit', amount: a('0.1'), price: a(price), timeInForce: 'IOC' });
  }

  beforeEach(async () => {
    BASE = `SC${(n += 1)}X`;
    SYM = `${BASE}-USDC`;
    const added = await askDirectly(server)(`${url}/test/market-add`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ symbol: SYM, baseAsset: BASE, quoteAsset: 'USDC', maxOrderQty: null, maxOrderNotional: null }),
    });
    expect(added.status).toBe(200);
    listings = new MemoryVenueListingStore();
    await listings.appendListing({
      venueId,
      symbol: SYM,
      version: 1,
      change: 'listing',
      opensAt: new Date('2026-01-01T00:00:00.000Z'),
      delistsAt: null,
      routing: 'show',
      approvalId: `test-stack-listing:${venueId}:${SYM}`,
      proposerId: 'TEST fixture',
      approverId: 'TEST fixture approval',
      executorId: 'TEST fixture',
      reason: 'TEST fixture listing',
      recordedAt: new Date('2026-01-01T00:00:00.000Z'),
    });
    door = new UserVenueDoor({
      connect: (watched = watchedVenue(() => HttpUserVenue.connect({ baseUrl: url, timeoutMs: 5000, fetch: askDirectly(server) }))).connect,
      appEnv: 'test',
      store: (actions = new InMemoryPreparedActionStore()),
      stepUp: { check: async () => ({ ok: true }) } as never,
      builder: { address: BUILDER, feeBps: a('1') },
      listings: new StoreVenueRoutingGate(listings),
      ordersPageMax: 100,
      slippageCapBps: 500,
      closeSlippageBps: 1000,
      spreadLimitBps: 5000,
      now: () => new Date(TEST_NOW_MS + doorAhead),
      recoverSigner: signedHere.recover,
      tradingRestriction: (gates = new MemoryTradingRestrictionRead()),
    } as never);
    doorAhead = 0;
    engineAhead = 0;
    inbox = new Map();
    busDown = false;
    freeze = new MemoryFreezeRead();
    store = new InMemorySpotConditionalStore();
    s = engine();
    for (const [who, asset] of [
      [owner, BASE],
      [owner, 'USDC'],
      [seller, BASE],
      [buyer, 'USDC'],
    ] as const)
      sim.deposit(account(who), asset, a(asset === 'USDC' ? '100000' : '10'), `chain:spot-cond:${id('d')}`);
    applyUnsigned(sim, account(), { kind: 'approve_builder_fee', builder: BUILDER, maxFeeBps: a('1') });
    await printAt('100');
  });

  async function approveAgent() {
    if ((await s.agent(person, owner)).approved) return;
    expect((await signAndSend(await s.prepareAgent(person, owner))).outcome).toMatchObject({ accepted: true });
  }

  const req = (over: Record<string, unknown>) => ({ owner, symbol: SYM, side: 'sell', quantity: '1', clientOrderId: id('c'), ...over });

  it('a crossed stop is sent once, signed by the agent key under its business key, even with two workers and a crash after the claim', async () => {
    await approveAgent();
    const made = await s.create(person, req({ kind: 'stop_limit', triggerPrice: '95', limitPrice: '94' }), REGION);
    if (made.restsOn !== 'engine') throw new Error('expected the engine');
    const row = store.rows.get(made.conditional.id)!;
    // Catches: a stop that a program's key moves out of the way, ends, or loses with the permission it runs on.
    const program = { ...person, kid: 'key-1' } as Principal;
    for (const ask of [
      () => s.create(program, req({ kind: 'stop_limit', triggerPrice: '95', limitPrice: '94' }), REGION),
      () => s.modify(program, row.id, { triggerPrice: '1', limitPrice: '1' }),
      () => s.cancel(program, row.id),
      () => s.revokeAgent(program, owner),
    ])
      await expect(ask()).rejects.toMatchObject({ code: 'scope.interactive_only' });
    expect([...store.rows.values()].filter((one) => one.status === 'armed')).toHaveLength(1);
    expect(await s.agent(person, owner)).toMatchObject({ approved: true });
    await printAt('94.5');
    expect(await store.move(row.id, 'armed', 'firing', new Date(TEST_NOW_MS))).toBe(true);
    const other = engine();
    await Promise.all([s.tick(), other.tick()]);
    await s.tick();
    const sent = await order(spotKeys.fire(row));
    expect(sent).toMatchObject({ side: 'sell', type: 'limit', timeInForce: 'GTC', status: 'open' });
    expect(sent!.price).toBe(a('94'));
    expect(sent!.amount).toBe(a('1'));
    expect((await sim.openOrders(account())).value.filter((o) => o.symbol === SYM).map((o) => o.venueClientOrderId)).toEqual([
      sent!.venueClientOrderId,
    ]);
    expect((await balance(BASE)).locked).toBe(a('1'));
    expect(store.rows.get(row.id)).toMatchObject({ status: 'fired' });
    const view = await s.cancel(person, row.id);
    expect(view.legs[0]).toMatchObject({ role: 'stop', status: 'cancelled', locked: '0' });
    expect(await order(spotKeys.fire(row))).toMatchObject({ status: 'canceled' });
    expect((await balance(BASE)).locked).toBe(a('0'));
  });

  // Catches: a triggered stop written off as failed because the venue could not be asked for a moment, so nothing is sold and nothing protects the holding any more; "venue_down" and a real refusal are one error class, so types pass.
  it.each(['prepare', 'submit'] as const)(
    'a crossed stop that finds the venue out of reach at its %s stays firing and sells once on the next pass',
    async (step) => {
      await approveAgent();
      await outside(buyer, { symbol: SYM, side: 'buy', type: 'limit', amount: a('1.1'), price: a('94'), timeInForce: 'GTC' });
      const made = await s.create(person, req({ kind: 'stop_market', triggerPrice: '95' }), REGION);
      if (made.restsOn !== 'engine') throw new Error('expected the engine');
      const row = () => store.rows.get(made.conditional.id)!;
      await printAt('94');
      watched.downOnceAt(step);
      await s.tick();
      expect(watched.asked.at(-1)).toEqual({ step, lane: 'order' });
      expect(row()).toMatchObject({ status: 'firing', failure: null });
      expect((await balance(BASE)).free).toBe(a('10'));
      await s.tick();
      await s.tick();
      expect(row()).toMatchObject({ status: 'fired', failure: null });
      expect(await order(spotKeys.fire(row()))).toMatchObject({ side: 'sell', type: 'market', status: 'filled' });
      expect((await balance(BASE)).free).toBe(a('9'));
    },
  );

  it('a stop-market fires as one IOC sell at the owner’s protection; a frozen account gets no order and the stop fails in words', async () => {
    await approveAgent();
    await outside(buyer, { symbol: SYM, side: 'buy', type: 'limit', amount: a('1.1'), price: a('94'), timeInForce: 'GTC' });
    const made = await s.create(person, req({ kind: 'stop_market', triggerPrice: '95' }), REGION);
    if (made.restsOn !== 'engine') throw new Error('expected the engine');
    await printAt('94');
    await s.tick();
    const row = store.rows.get(made.conditional.id)!;
    const sent = await order(spotKeys.fire(row));
    expect(sent).toMatchObject({ side: 'sell', type: 'market', status: 'filled' });
    expect(row.status).toBe('fired');

    const frozen = await s.create(person, req({ kind: 'stop_market', triggerPrice: '93' }), REGION);
    if (frozen.restsOn !== 'engine') throw new Error('expected the engine');
    freeze.frozenUsers.add(USER);
    await printAt('92');
    await s.tick();
    expect(store.rows.get(frozen.conditional.id)).toMatchObject({
      status: 'failed',
      failure: 'your account is frozen, so our engine sent no order',
    });
    expect(await door.stored(person, spotKeys.fire(store.rows.get(frozen.conditional.id)!))).toBeNull();
  });

  describe('a stop on a coin in an account that its owner froze', () => {
    const HOUR = 60 * 60 * 1000;
    const after = (hours: number) => (engineAhead = doorAhead = hours * HOUR);
    async function freezeNow(by: 'owner' | 'us' = 'owner') {
      const since = new Date(TEST_NOW_MS + engineAhead);
      freeze.frozenUsers.add(USER);
      freeze.moments.set(USER, since);
      gates.selfFrozenUsers.add(USER);
      await s.applySelfFreeze(USER, by === 'owner' ? since : null);
    }
    const thaw = () => {
      freeze.frozenUsers.delete(USER);
      gates.selfFrozenUsers.delete(USER);
    };
    async function stop(over: Record<string, unknown> = {}) {
      await approveAgent();
      const made = await s.create(person, req({ kind: 'stop_market', triggerPrice: '95', ...over }), REGION);
      if (made.restsOn !== 'engine') throw new Error('expected the engine');
      return () => store.rows.get(made.conditional.id)!;
    }
    async function falls() {
      await outside(buyer, { symbol: SYM, side: 'buy', type: 'limit', amount: a('20'), price: a('94.5'), timeInForce: 'GTC' });
      await outside(seller, { symbol: SYM, side: 'sell', type: 'limit', amount: a('0.1'), price: a('94.5'), timeInForce: 'IOC' });
      for (const worker of [s, engine(), s]) await worker.tick();
    }
    const sold = async () => (await sim.fills(account(), new Date(0))).value.filter((x) => x.symbol === SYM && x.side === 'sell');

    // Catches: a freeze that takes the protection of a coin away, or one that sells twice, more than is held, or to somebody else.
    it.each([
      { kind: 'stop_market', quantity: '4' },
      { kind: 'stop_market', quantity: '10' },
      { kind: 'stop_limit', limitPrice: '94', quantity: '4' },
      { kind: 'oco', takeProfitPrice: '110', quantity: '4' },
    ])('goes on when it was set more than a day before, and sells once into that account: $kind $quantity', async (over) => {
      const row = await stop(over);
      const dollars = (await balance('USDC')).free;
      after(24.01);
      await freezeNow();
      expect(['armed', 'open']).toContain(row().status);
      expect(await s.agent(person, owner)).toMatchObject({ approved: false });
      await falls();
      expect(row()).toMatchObject({ status: 'fired', failure: null, cancelReason: null });
      const sales = await sold();
      expect(sales.reduce((all, one) => all + one.amount, 0n)).toBe(a(over.quantity));
      expect((await balance(BASE)).free + (await balance(BASE)).locked).toBe(a('10') - a(over.quantity));
      const fees = sales.reduce((all, one) => all + one.venueFee + one.builderFee, 0n);
      expect((await balance('USDC')).free - dollars).toBe(sales.reduce((all, one) => all + mul(one.amount, one.price), 0n) - fees);
    });

    // Catches: a stop that whoever got in set or moved just before the freeze, which then sells for them while nobody can act.
    it.each([
      { what: 'set an hour too late', hours: 23 },
      { what: 'set exactly a day before', hours: 24 },
      { what: 'moved since', hours: 48, moved: 47 },
      { what: 'one that buys', hours: 48, over: { side: 'buy', triggerPrice: '105' } },
      { what: 'frozen by us and not by its owner', hours: 48, by: 'us' as const },
    ])('ends with the freeze, and sells nothing: $what', async ({ hours, moved, over, by }) => {
      const row = await stop(over);
      if (moved !== undefined) {
        after(moved);
        await s.modify(person, row().id, { triggerPrice: '96' });
      }
      after(hours);
      await freezeNow(by);
      expect(row()).toMatchObject({ status: 'cancelled', cancelReason: 'account_frozen' });
      await (over ? printAt('106') : falls());
      await s.tick();
      expect(await sold()).toEqual([]);
      expect((await balance(BASE)).free).toBe(a('10'));
    });

    it('sells what a thin book left of it as well', async () => {
      const row = await stop({ quantity: '5' });
      after(25);
      await freezeNow();
      await outside(buyer, { symbol: SYM, side: 'buy', type: 'limit', amount: a('2'), price: a('94.5'), timeInForce: 'GTC' });
      await outside(seller, { symbol: SYM, side: 'sell', type: 'limit', amount: a('0.1'), price: a('94.5'), timeInForce: 'IOC' });
      await s.tick();
      expect(row().status).toBe('firing');
      await outside(buyer, { symbol: SYM, side: 'buy', type: 'limit', amount: a('20'), price: a('94'), timeInForce: 'GTC' });
      after(26);
      await s.tick();
      expect(row()).toMatchObject({ status: 'fired', failure: null });
      expect((await balance(BASE)).free).toBe(a('5'));
    });

    // Catches: a stop too young to stay that sells all the same, because the word of the freeze hasn't reached us yet.
    it('asks by itself before it sells, also where nobody told it of the freeze', async () => {
      const row = await stop();
      after(23);
      freeze.frozenUsers.add(USER);
      freeze.moments.set(USER, new Date(TEST_NOW_MS + engineAhead));
      await falls();
      expect(row()).toMatchObject({ status: 'failed', failure: 'your account is frozen, so our engine sent no order' });
      expect(await sold()).toEqual([]);
    });

    // Catches: the key that one old stop may still use, used for anything else.
    it('leaves its key good for that one sale: no other order, account, coin, size or price, and nothing new', async () => {
      const row = await stop({ quantity: '4' });
      after(25);
      await freezeNow();
      await store.move(row().id, 'armed', 'firing', new Date(TEST_NOW_MS + engineAhead));
      const sale: PlaceUserOrderIntent = {
        kind: 'place_order',
        symbol: SYM,
        side: 'sell',
        type: 'market',
        amount: a('4'),
        price: a('90'),
        timeInForce: 'IOC',
        reduceOnly: false,
        clientOrderKey: spotKeys.fire(row()),
        builderFee: null,
      };
      for (const intent of [
        { ...sale, amount: a('5') },
        { ...sale, side: 'buy' as const },
        { ...sale, type: 'limit' as const, timeInForce: 'GTC' as const },
        { ...sale, clientOrderKey: `order:${owner}:${id('other')}` },
      ])
        await expect(s.sendAsAgent(row(), intent, { stop: row() })).rejects.toMatchObject({ code: 'trade.account_frozen_self' });
      expect(await s.sendAsAgent({ ...row(), owner: trader('thief') }, sale, { stop: row() })).toMatchObject({ kind: 'refused' });
      expect(await s.sendAsAgent(row(), sale)).toMatchObject({
        kind: 'refused',
        detail: 'your account is frozen, so our engine sent no order',
      });
      await expect(s.create(person, req({ kind: 'stop_market', triggerPrice: '90' }), REGION)).rejects.toMatchObject({ status: 409 });
      expect(await sold()).toEqual([]);
      await outside(buyer, { symbol: SYM, side: 'buy', type: 'limit', amount: a('4'), price: a('94.5'), timeInForce: 'GTC' });
      expect(await s.sendAsAgent(row(), sale, { stop: row() })).toMatchObject({ kind: 'done' });
    });

    it('can be taken back by its owner in the freeze, but not moved', async () => {
      const row = await stop();
      after(25);
      await freezeNow();
      await expect(s.modify(person, row().id, { triggerPrice: '90' })).rejects.toMatchObject({ code: 'trade.account_frozen_self' });
      await s.cancel(person, row().id);
      expect(row().status).toBe('cancelled');
      await falls();
      expect(await sold()).toEqual([]);
    });

    // Catches: a stop that sells while nobody can say anything about the account, or is given up because nobody could for a moment.
    it('waits while nobody can say whether the account is frozen, and sells once somebody can', async () => {
      const row = await stop();
      after(25);
      await freezeNow();
      for (const silent of [freeze, gates]) {
        silent.down = true;
        await falls();
        expect(row()).toMatchObject({ status: 'firing', failure: null });
        expect(await sold()).toEqual([]);
        silent.down = false;
      }
      await falls();
      expect(row().status).toBe('fired');
      expect(await sold()).toHaveLength(1);
    });

    it('still sells after the account is open again, and not once its owner took the permission back', async () => {
      const row = await stop({ quantity: '4' });
      const second = await stop({ quantity: '4', triggerPrice: '80' });
      after(25);
      await freezeNow();
      after(30);
      thaw();
      await falls();
      expect(row().status).toBe('fired');
      expect(second().status).toBe('armed');
      const revoke = await s.revokeAgent(person, owner);
      expect(revoke).toBeTruthy();
      expect(second()).toMatchObject({ status: 'cancelled', cancelReason: 'agent_revoked' });
    });
  });

  describe('a stop on a coin the person goes on trading', () => {
    /** A sale of their own, signed by their wallet: at a price above, it waits and holds the coin. */
    const sale = async (amount: string, price: string, timeInForce: 'GTC' | 'IOC' = 'GTC') => {
      const key = `order:${owner}:${id('own')}`;
      await signAndSend(
        await door.prepare(person, {
          owner,
          signer: { role: 'owner', address: owner },
          intent: {
            kind: 'place_order',
            symbol: SYM,
            side: 'sell',
            type: 'limit',
            amount: a(amount),
            price: a(price),
            timeInForce,
            reduceOnly: false,
            clientOrderKey: key,
            builderFee: null,
          },
        }),
      );
      return key;
    };
    const buyers = (amount: string, price: string) =>
      outside(buyer, { symbol: SYM, side: 'buy', type: 'limit', amount: a(amount), price: a(price), timeInForce: 'GTC' });
    async function stopFor(quantity: string) {
      await approveAgent();
      const made = await s.create(person, req({ kind: 'stop_market', triggerPrice: '95', quantity }), REGION);
      if (made.restsOn !== 'engine') throw new Error('expected the engine');
      return () => store.rows.get(made.conditional.id)!;
    }

    // Catches: a stop for the whole holding that the exchange refuses because a part was sold or waits in another sale, so that nothing is sold.
    it.each([
      { what: 'all of it is still there', soldBefore: '0', waiting: [], sells: '10' },
      { what: 'a part was sold', soldBefore: '4', waiting: [], sells: '6' },
      { what: 'a part waits to be sold higher', soldBefore: '0', waiting: ['3'], sells: '10' },
      { what: 'all of it waits to be sold higher', soldBefore: '0', waiting: ['10'], sells: '10' },
      { what: 'a part was sold and the rest waits in two sales', soldBefore: '1', waiting: ['4', '5'], sells: '9' },
    ])('sells exactly what the person still has, once: $what', async ({ soldBefore, waiting, sells }) => {
      const row = await stopFor('10');
      if (soldBefore !== '0') {
        await buyers(soldBefore, '99');
        await sale(soldBefore, '99', 'IOC');
      }
      const targets = [];
      for (const [i, amount] of waiting.entries()) targets.push(await sale(amount, String(120 + i)));
      expect((await balance(BASE)).free).toBe(a('10') - a(soldBefore) - waiting.reduce((sum, x) => sum + a(x), 0n));
      await buyers('20', '94');
      await printAt('94');
      for (const worker of [s, engine(), s]) await worker.tick();
      expect(row()).toMatchObject({ status: 'fired', failure: null });
      expect(await order(spotKeys.fire(row()))).toMatchObject({ side: 'sell', status: 'filled', amount: a(sells), filled: a(sells) });
      for (const key of targets) expect(await order(key)).toMatchObject({ status: 'canceled' });
      expect(await balance(BASE)).toMatchObject({ free: a('0'), locked: a('0') });
    });

    const later = (ms: number) => (engineAhead = doorAhead = ms);
    const pass = async () => {
      for (const worker of [s, engine(), s]) await worker.tick();
    };
    const sales = async () =>
      [...(await door.storedByPrefix(person, 'spot-cond:fire:'))].map(({ businessKey, lastOutcome }) => ({
        key: businessKey.split(':').slice(4).join(':') || 'first',
        filled: lastOutcome?.definite && lastOutcome.accepted ? lastOutcome.order!.filled : null,
      }));
    const leg = async (rowId: string) => (await s.list(person, owner)).find((one) => one.id === rowId)!.legs.at(-1)!;

    // Catches: a stop that is over once a thin book took a part of it, so that nothing protects the rest; or the rest sold twice.
    it('sells the rest too when the book took only a part, and never more than it was set for', async () => {
      const row = await stopFor('9');
      await buyers('4.1', '94');
      await printAt('94');
      await pass();
      expect(row()).toMatchObject({ status: 'firing', failure: null });
      expect(await sales()).toEqual([{ key: 'first', filled: a('4') }]);
      expect(await leg(row().id)).toMatchObject({ filled: '4' });
      // The book gets a moment to fill up again.
      await buyers('3', '93');
      later(14_000);
      await pass();
      expect(await sales()).toHaveLength(1);
      later(15_000);
      await pass();
      await buyers('20', '92');
      later(30_000);
      await pass();
      later(60_000);
      await pass();
      expect(await sales()).toEqual([
        { key: 'first', filled: a('4') },
        { key: 'try:2', filled: a('3') },
        { key: 'try:3', filled: a('2') },
      ]);
      expect(row()).toMatchObject({ status: 'fired', failure: null });
      expect(await leg(row().id)).toMatchObject({ status: 'filled', filled: '9' });
      expect(await balance(BASE)).toMatchObject({ free: a('1'), locked: a('0') });
    });

    it('sells the rest at once when others trade below the worst price that it took', async () => {
      const row = await stopFor('10');
      await buyers('4.1', '94');
      await printAt('94');
      await pass();
      await buyers('20', '80');
      await printAt('80');
      await s.tick();
      expect(row()).toMatchObject({ status: 'fired' });
      expect(await sales()).toEqual([
        { key: 'first', filled: a('4') },
        { key: 'try:2', filled: a('6') },
      ]);
    });

    it.each(['stop_market', 'oco'] as const)('waits while nobody buys, and sells as soon as somebody does: %s', async (kind) => {
      await approveAgent();
      const over = kind === 'oco' ? { takeProfitPrice: '120' } : {};
      const made = await s.create(person, req({ kind, triggerPrice: '95', quantity: '10', ...over }), REGION);
      if (made.restsOn !== 'engine') throw new Error('expected the engine');
      const row = () => store.rows.get(made.conditional.id)!;
      const target = kind === 'stop_market' ? await sale('10', '120') : spotKeys.leg(row(), 'tp');
      await printAt('94');
      await pass();
      expect(row()).toMatchObject({ status: 'firing', failure: null });
      expect(await sales()).toEqual([]);
      // What waits to be sold higher stays until the stop can sell.
      expect(await order(target)).toMatchObject({ status: 'open', amount: a('10') });
      await buyers('20', '94');
      await pass();
      expect(row()).toMatchObject({ status: 'fired', failure: null });
      expect(await sales()).toEqual([{ key: 'first', filled: a('10') }]);
    });

    // Catches: the rest sent again under a new key while nobody knows what became of it.
    it('asks what became of the rest before it sends it again', async () => {
      const row = await stopFor('10');
      await buyers('4.1', '94');
      await printAt('94');
      await pass();
      await buyers('20', '93');
      later(15_000);
      const submit = door.submit.bind(door);
      const lost = vi.spyOn(door, 'submit').mockImplementationOnce(async (...args) => {
        await submit(...args);
        throw new Error('TEST: the answer got lost');
      });
      await s.tick();
      expect(lost).toHaveBeenCalledOnce();
      expect(row().status).toBe('firing');
      later(120_000);
      await pass();
      expect(row().status).toBe('fired');
      expect((await sales()).map(({ key }) => key)).toEqual(['first', 'try:2']);
      expect(await balance(BASE)).toMatchObject({ free: a('0'), locked: a('0') });
    });

    it('ends when the person sells the rest themselves, and leaves what they buy later alone', async () => {
      const row = await stopFor('10');
      await buyers('4.1', '94');
      await printAt('94');
      await pass();
      await buyers('6', '93');
      await sale('6', '93', 'IOC');
      await buyers('20', '92');
      later(60_000);
      await pass();
      expect(row()).toMatchObject({ status: 'fired', failure: null });
      sim.deposit(account(), BASE, a('3'), `chain:spot-cond:${id('d')}`);
      later(120_000);
      await pass();
      expect((await balance(BASE)).free).toBe(a('3'));
      expect(await sales()).toHaveLength(1);
    });

    it('can be taken back while it still sells', async () => {
      const row = await stopFor('10');
      await buyers('4.1', '94');
      await printAt('94');
      await pass();
      expect(await s.cancel(person, row().id)).toMatchObject({ status: 'cancelled' });
      await buyers('20', '93');
      later(60_000);
      await pass();
      expect((await balance(BASE)).free).toBe(a('6'));
    });

    it('gives up only after two hours in which nothing was sold, and says what it sold before', async () => {
      const row = await stopFor('10');
      await buyers('4.1', '94');
      await printAt('94');
      await pass();
      // The worst price is read while somebody stands at 93.9, and only the one at 80 is left when the order arrives.
      await buyers('0.1', '80');
      vi.spyOn(door, 'marketWorstPrice').mockResolvedValue(a('93.9'));
      const first = 15_000;
      for (let at = first; at < first + 2 * 60 * 60_000; at += 60_000) {
        later(at);
        await s.tick();
      }
      expect(row()).toMatchObject({ status: 'firing', failure: null });
      for (let at = first + 2 * 60 * 60_000; at <= first + 2.2 * 60 * 60_000; at += 60_000) {
        later(at);
        await s.tick();
      }
      expect(row()).toMatchObject({ status: 'failed', failure: expect.stringContaining('it sold 4 of 10, and the rest did not sell: ') });
      expect((await sales()).length).toBeLessThan(40);
      expect((await balance(BASE)).free).toBe(a('6'));
    });

    // Catches: somebody who thinks they are out, while a part of their coin falls on without a stop.
    it('says once how much stands without the stop while it goes on, and again when it gives up', async () => {
      const row = await stopFor('9');
      await buyers('4.1', '94');
      await printAt('94');
      await pass();
      later(4_000);
      await pass();
      expect([...told]).toEqual([]);
      later(5_000);
      busDown = true;
      await pass();
      busDown = false;
      await pass();
      later(9_000);
      await pass();
      expect([...told]).toEqual(['open: 5 -USDC at 95']);
      await buyers('3', '93');
      later(20_000);
      await pass();
      expect(row().status).toBe('firing');
      vi.spyOn(door, 'marketWorstPrice').mockRejectedValue(
        new VenueRefusalError({ venueId, code: 'market_delisted', detail: 'TEST: gone' }),
      );
      busDown = true;
      later(40_000);
      await s.tick();
      expect(row()).toMatchObject({ status: 'failed', failure: 'it sold 7 of 9, and the rest did not sell: TEST: gone' });
      busDown = false;
      for (const worker of [engine(), engine(), s]) await worker.tick();
      expect([...told]).toEqual(['open: 5 -USDC at 95', 'ended: 2 -USDC at 95']);
    });

    it('counts only what the person still has', async () => {
      await stopFor('10');
      await buyers('4.1', '94');
      await printAt('94');
      await pass();
      await buyers('5', '93');
      await sale('5', '93', 'IOC');
      later(6_000);
      await pass();
      expect([...told]).toEqual(['open: 1 -USDC at 95']);
    });

    // Catches: the rest of a stop offered in a size that the exchange never takes, again and again and without a word.
    it('sells the rest in whole steps after a buyer took an uneven part, and is done with what is less than one', async () => {
      const venue = await door.venue();
      const markets = venue.markets.bind(venue);
      const steps = vi.spyOn(venue, 'markets').mockImplementation(async (who) => {
        const read = await markets(who);
        return { ...read, value: read.value.map((one) => (one.symbol === SYM ? { ...one, lotSize: a('0.5') } : one)) };
      });
      // They hold a little more than the stop covers, so what they hold does not set the size.
      const row = await stopFor('9.5');
      await buyers('4.3', '94');
      await printAt('94');
      await pass();
      await buyers('20', '93');
      for (const ms of [15_000, 30_000, 45_000]) {
        later(ms);
        await pass();
      }
      steps.mockRestore();
      expect(await sales()).toEqual([
        { key: 'first', filled: a('4.2') }, // The print itself took 0.1 of the 4.3.
        { key: 'try:2', filled: a('5') },
      ]);
      expect(row()).toMatchObject({ status: 'fired', failure: null });
    });

    it('ends at once when the exchange turns the order itself away before it is sent', async () => {
      const row = await stopFor('10');
      await buyers('20', '94');
      await printAt('94');
      vi.spyOn(door, 'marketWorstPrice').mockRejectedValue(
        new VenueRefusalError({ venueId, code: 'venue_rejected', detail: 'TEST: no such size' }),
      );
      await pass();
      expect(row()).toMatchObject({ status: 'failed', failure: 'TEST: no such size' });
      expect(await sales()).toEqual([]);
    });

    describe('when the exchange says no', () => {
      let noes: string[] = [];
      let code: VenueRefusalCode = 'venue_rejected';
      let heard = 0;
      beforeEach(() => {
        [noes, heard, code] = [[], 0, 'venue_rejected'];
        const submit = HttpUserVenue.prototype.submit;
        vi.spyOn(HttpUserVenue.prototype, 'submit').mockImplementation(async function (this: HttpUserVenue, ...args) {
          const { intent } = args[0];
          if (intent.kind !== 'place_order' || !intent.clientOrderKey.startsWith('spot-cond:fire:')) return submit.apply(this, args);
          heard += 1;
          const detail = noes.shift();
          if (detail === undefined) return submit.apply(this, args);
          const asOf = new Date(TEST_NOW_MS + engineAhead);
          return { definite: true, accepted: false, refusal: { venueId, code, detail }, asOf };
        });
      });
      afterEach(() => void vi.restoreAllMocks());
      const busy = (times: number) => (noes = Array.from({ length: times }, () => 'TEST: too many requests'));
      const reached = async (over: Record<string, unknown> = {}) => {
        await approveAgent();
        const made = await s.create(person, req({ kind: 'stop_market', triggerPrice: '95', quantity: '5', ...over }), REGION);
        if (made.restsOn !== 'engine') throw new Error('expected the engine');
        await buyers('20', '94');
        await printAt('94');
        return () => store.rows.get(made.conditional.id)!;
      };

      // Catches: a stop written off for good because the exchange was busy for a second.
      it.each([{}, { kind: 'stop_limit', limitPrice: '93' }, { kind: 'oco', takeProfitPrice: '120' }])(
        'sells once as soon as a busy exchange takes it, also after a restart in between: %o',
        async (over) => {
          const row = await reached(over);
          busy(2);
          await pass();
          expect(row()).toMatchObject({ status: 'firing', failure: null });
          expect(heard).toBe(1);
          later(1_000);
          await pass();
          expect(heard).toBe(2);
          later(2_000);
          await pass();
          expect(heard).toBe(2);
          later(3_000);
          await pass();
          expect(row()).toMatchObject({ status: 'fired', failure: null });
          expect(await sales()).toEqual([
            { key: 'first', filled: null },
            { key: 'try:2', filled: null },
            { key: 'try:3', filled: a('5') },
          ]);
          expect(await balance(BASE)).toMatchObject({ free: a('5'), locked: a('0') });
          later(60_000);
          await pass();
          expect([...told]).toEqual([]);
        },
      );

      // Catches: a busy exchange asked every second, and a stop that is over within a minute of a fast fall.
      it('asks a busy exchange ever more rarely, also while the price runs away, and is still there an hour later', async () => {
        const row = await reached();
        busy(1000);
        await pass();
        await printAt('80');
        for (let second = 1; second <= 60; second += 1) {
          later(second * 1_000);
          await s.tick();
        }
        expect(heard).toBe(6);
        for (let minute = 2; minute <= 60; minute += 1) {
          later(minute * 60_000);
          await s.tick();
        }
        expect(heard).toBeLessThan(25);
        expect(row()).toMatchObject({ status: 'firing', failure: null });
        noes = [];
        later(66 * 60_000);
        await pass();
        expect(row()).toMatchObject({ status: 'fired', failure: null });
        expect((await balance(BASE)).free).toBe(a('5'));
      });

      it('ends at once on a no that would only be heard again', async () => {
        const row = await reached();
        busy(1);
        code = 'market_delisted';
        await pass();
        later(600_000);
        await pass();
        expect(row()).toMatchObject({ status: 'failed', failure: 'TEST: too many requests' });
        expect(heard).toBe(1);
        expect([...told]).toEqual(['ended: 5 -USDC at 95']);
      });

      // Catches: a stop that still sells after its person took it back, froze the account, or sold the coin and bought it again.
      it.each(['cancelled', 'frozen', 'sold and bought again'] as const)(
        'sells nothing later when it was %s between two tries',
        async (what) => {
          const row = await reached();
          busy(1);
          await pass();
          if (what === 'cancelled') await s.cancel(person, row().id);
          else if (what === 'frozen') {
            freeze.frozenUsers.add(USER);
            freeze.moments.set(USER, new Date(TEST_NOW_MS));
            await s.applySelfFreeze(USER, new Date(TEST_NOW_MS));
          } else {
            await sale('10', '94', 'IOC');
            await pass();
            sim.deposit(account(), BASE, a('3'), `chain:spot-cond:${id('d')}`);
          }
          const has = (await balance(BASE)).free;
          later(3_600_000);
          await pass();
          expect(row().status).toBe('cancelled');
          expect(heard).toBe(1);
          expect((await balance(BASE)).free).toBe(has);
        },
      );

      it('sells no more than is left when the person sold some of it between two tries', async () => {
        const row = await reached({ quantity: '8' });
        busy(1);
        await pass();
        await sale('7', '94', 'IOC');
        later(5_000);
        await pass();
        expect(row()).toMatchObject({ status: 'fired' });
        expect((await sales()).at(-1)).toEqual({ key: 'try:2', filled: a('3') });
        expect(await balance(BASE)).toMatchObject({ free: a('0'), locked: a('0') });
      });
    });

    it('takes down no more of the waiting sales than it needs, and never the target of another stop', async () => {
      const row = await stopFor('4');
      const [near, far] = [await sale('3', '120'), await sale('3', '130')];
      const pair = await s.create(person, req({ kind: 'oco', takeProfitPrice: '125', triggerPrice: '80', quantity: '3' }), REGION);
      if (pair.restsOn !== 'engine') throw new Error('expected the engine');
      // 10 in all, 3 of them in the pair: 7 are there for stops of their own.
      await expect(s.create(person, req({ kind: 'stop_market', triggerPrice: '95', quantity: '7.1' }), REGION)).rejects.toMatchObject({
        code: 'trade.spot_conditional_insufficient',
      });
      await buyers('20', '94');
      await printAt('94');
      await s.tick();
      await s.tick();
      expect(row()).toMatchObject({ status: 'fired' });
      expect((await order(spotKeys.fire(row())))!.filled).toBe(a('4'));
      expect([(await order(near))!.status, (await order(far))!.status]).toEqual(['open', 'canceled']);
      expect(store.rows.get(pair.conditional.id)).toMatchObject({ status: 'open' });
      expect(await order(spotKeys.leg(store.rows.get(pair.conditional.id)!, 'tp'))).toMatchObject({ status: 'open', amount: a('3') });
    });

    // Catches: a stop that ends for good, or sells only what is free, because the exchange was busy when it took a waiting sale down.
    it.each([
      { waits: '10', free: '0' },
      { waits: '6', free: '4' },
    ])('waits when a busy exchange keeps a sale of $waits standing, then sells all of it once', async ({ waits, free }) => {
      const submit = HttpUserVenue.prototype.submit;
      let noes = 2;
      const busy = vi.spyOn(HttpUserVenue.prototype, 'submit').mockImplementation(async function (this: HttpUserVenue, ...args) {
        if (args[0].intent.kind !== 'cancel_orders' || noes === 0) return submit.apply(this, args);
        noes -= 1;
        const refusal = { venueId, code: 'venue_rejected' as const, detail: 'TEST: too many requests' };
        return { definite: true, accepted: false, refusal, asOf: new Date(TEST_NOW_MS + engineAhead) };
      });
      try {
        const row = await stopFor('10');
        const target = await sale(waits, '120');
        await buyers('20', '94');
        await printAt('94');
        for (const [ms, left] of [
          [0, 1],
          [1_000, 0],
        ] as const) {
          later(ms);
          await s.tick();
          await s.tick();
          expect(noes).toBe(left);
          expect(row()).toMatchObject({ status: 'firing', failure: null });
          expect(await sales()).toEqual([]);
          expect((await balance(BASE)).free).toBe(a(free));
        }
        later(3_000);
        await pass();
        expect(row()).toMatchObject({ status: 'fired', failure: null });
        expect(await order(target)).toMatchObject({ status: 'canceled' });
        expect(await sales()).toEqual([{ key: 'first', filled: a('10') }]);
      } finally {
        busy.mockRestore();
      }
    });

    it.each(['routing', 'freeze'] as const)('leaves the waiting sales alone when the stop itself may not sell: %s', async (how) => {
      const row = await stopFor('10');
      const target = await sale('10', '120');
      await buyers('20', '93');
      if (how === 'routing') await stopRouting();
      else freeze.frozenUsers.add(USER);
      await printAt('94');
      await s.tick();
      expect(row()).toMatchObject({ status: 'failed', failure: expect.stringContaining('your sales that wait were left as they are') });
      expect(await order(target)).toMatchObject({ status: 'open', amount: a('10') });
      expect(await door.stored(person, spotKeys.fire(row()))).toBeNull();
    });

    it('a stop whose way to the exchange breaks while it takes down a waiting sale goes on where it was, and sells once', async () => {
      const row = await stopFor('10');
      const target = await sale('10', '120');
      await buyers('20', '94');
      await printAt('94');
      watched.downOnceAt('submit');
      await s.tick();
      expect(row()).toMatchObject({ status: 'firing', failure: null });
      expect(await door.stored(person, spotKeys.fire(row()))).toBeNull();
      const realSend = s.sendAsAgent.bind(s);
      let lost = 0;
      s.sendAsAgent = (async (one: never, intent: never) => {
        const answer = await realSend(one, intent);
        if ((intent as { kind: string }).kind !== 'cancel_orders' || lost > 0) return answer;
        lost += 1;
        return { kind: 'pending' };
      }) as typeof s.sendAsAgent;
      await s.tick();
      expect([lost, row().status, (await order(target))!.status]).toEqual([1, 'firing', 'canceled']);
      await s.tick();
      await s.tick();
      expect(row().status).toBe('fired');
      expect((await order(spotKeys.fire(row())))!.filled).toBe(a('10'));
      expect(await balance(BASE)).toMatchObject({ free: a('0'), locked: a('0') });
    });

    it('a stop with nothing left to sell ends after two looks, so it never sells what is bought later; a bigger one than the coin is refused', async () => {
      await approveAgent();
      await expect(s.create(person, req({ kind: 'stop_market', triggerPrice: '95', quantity: '10.1' }), REGION)).rejects.toMatchObject({
        code: 'trade.spot_conditional_insufficient',
      });
      const row = await stopFor('10');
      await buyers('10', '99');
      await sale('10', '99', 'IOC');
      for (const [ahead, status] of [
        [10_000, 'armed'],
        [31_000, 'armed'],
        [40_000, 'armed'],
        [62_000, 'cancelled'],
      ] as const) {
        engineAhead = ahead;
        await s.tick();
        expect([ahead, row().status]).toEqual([ahead, status]);
      }
      expect(row().cancelReason).toBe('nothing_left');
      const other = await stopFor('0.1').catch((e: unknown) => e);
      expect(other).toMatchObject({ code: 'trade.spot_conditional_insufficient' });
    });
  });

  async function stopRouting() {
    expect(
      await listings.appendListing({
        venueId,
        symbol: SYM,
        version: 2,
        change: 'routing',
        opensAt: new Date('2026-01-01T00:00:00.000Z'),
        delistsAt: null,
        routing: 'stop',
        approvalId: `test-routing-stop:${venueId}:${SYM}`,
        proposerId: 'TEST fixture',
        approverId: 'TEST fixture approval',
        executorId: 'TEST fixture',
        reason: 'TEST fixture routing stop',
        recordedAt: new Date(TEST_NOW_MS),
      }),
    ).toBe('written');
  }
  const ROUTING_STOPPED = () => `INTAFACED stopped routing new orders to ${SYM}`;

  it('an OCO whose stop loss our own door refuses keeps its take profit resting, fails in words, and a cancel takes the take profit down', async () => {
    await approveAgent();
    const made = await s.create(person, req({ kind: 'oco', takeProfitPrice: '110', triggerPrice: '95' }), REGION);
    if (made.restsOn !== 'engine') throw new Error('expected the engine');
    const row = store.rows.get(made.conditional.id)!;
    expect((await balance(BASE)).locked).toBe(a('1'));
    await outside(buyer, { symbol: SYM, side: 'buy', type: 'limit', amount: a('1'), price: a('93'), timeInForce: 'GTC' });
    await stopRouting();
    await printAt('94');
    await s.tick();
    expect(store.rows.get(row.id)).toMatchObject({
      status: 'failed',
      failure: `${ROUTING_STOPPED()}; the take profit was left resting`,
    });
    expect(await order(spotKeys.leg(row, 'tp'))).toMatchObject({ status: 'open', amount: a('1'), price: a('110') });
    expect((await balance(BASE)).locked).toBe(a('1'));
    expect(await door.stored(person, spotKeys.fire(row))).toBeNull();
    const failed = (await s.list(person, owner)).find((c) => c.id === row.id)!;
    expect(failed.legs).toEqual([
      expect.objectContaining({ role: 'take_profit', status: 'open' }),
      expect.objectContaining({ role: 'stop_loss', status: 'failed' }),
    ]);
    const cleared = await s.cancel(person, row.id);
    expect(cleared.legs[0]).toMatchObject({ role: 'take_profit', status: 'cancelled', locked: '0' });
    expect(await order(spotKeys.leg(row, 'tp'))).toMatchObject({ status: 'canceled' });
    expect((await balance(BASE)).locked).toBe(a('0'));
  });

  it('an engine pass that runs while the person’s OCO is being placed leaves its take profit to that request (#9113)', async () => {
    await approveAgent();
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    let passSending!: () => void;
    const passSent = new Promise<void>((r) => (passSending = r));
    let pass: Promise<unknown> = Promise.resolve();
    const inPass = new AsyncLocalStorage<true>();
    const venue = await door.venue();
    const submit = venue.submit.bind(venue);
    venue.submit = async (...x: Parameters<typeof submit>) => {
      if (inPass.getStore()) {
        passSending();
        await held;
      }
      return submit(...x);
    };
    const createOnce = store.createOnce.bind(store);
    store.createOnce = async (row) => {
      const stored = await createOnce(row);
      pass = inPass.run(true, () => s.tick());
      await Promise.race([passSent, pass]);
      return stored;
    };
    try {
      const made = await s.create(person, req({ kind: 'oco', takeProfitPrice: '110', triggerPrice: '95' }), REGION);
      if (made.restsOn !== 'engine') throw new Error('expected the engine');
      expect(made.conditional).toMatchObject({ kind: 'oco', status: 'open' });
      expect(made.conditional.legs[0]).toMatchObject({ role: 'take_profit', status: 'open', locked: '1' });
    } finally {
      release();
      await pass;
      venue.submit = submit;
    }
    expect((await sim.openOrders(account())).value.filter((o) => o.symbol === SYM)).toHaveLength(1);
    expect((await balance(BASE)).locked).toBe(a('1'));
  });

  it('a crossed stop loss first cancels the take profit, releasing its lock, then sells what the take profit did not', async () => {
    await approveAgent();
    await outside(buyer, { symbol: SYM, side: 'buy', type: 'limit', amount: a('2'), price: a('94'), timeInForce: 'GTC' });
    const made = await s.create(person, req({ kind: 'oco', takeProfitPrice: '110', triggerPrice: '95' }), REGION);
    if (made.restsOn !== 'engine') throw new Error('expected the engine');
    await printAt('94');
    await s.tick();
    const row = store.rows.get(made.conditional.id)!;
    expect(row.status).toBe('fired');
    expect(await order(spotKeys.leg(row, 'tp'))).toMatchObject({ status: 'canceled', locked: a('0') });
    const sl = await order(spotKeys.fire(row));
    expect(sl).toMatchObject({ side: 'sell', type: 'market', status: 'filled' });
    expect(sl!.filled).toBe(a('1'));
    expect((await balance(BASE)).locked).toBe(a('0'));
    expect(await fillsOf(sl!.venueClientOrderId)).not.toHaveLength(0);
  });

  it('a stop the person moved after the pass read its rows is not fired at its old trigger and old limit', async () => {
    await approveAgent();
    const made = await s.create(person, req({ kind: 'stop_limit', triggerPrice: '95', limitPrice: '94' }), REGION);
    if (made.restsOn !== 'engine') throw new Error('expected the engine');
    const rowId = made.conditional.id;
    await printAt('95');
    const realLive = store.live.bind(store);
    store.live = async () => {
      const snapshot = await realLive();
      expect(await s.modify(person, rowId, { triggerPrice: '90', limitPrice: '89' })).toMatchObject({
        triggerPrice: '90',
        status: 'armed',
      });
      return snapshot;
    };
    await s.tick();
    store.live = realLive;
    expect(store.rows.get(rowId)!.status).toBe('armed');
    const stored = await door.stored(person, spotKeys.fire(store.rows.get(rowId)!));
    expect(stored).toBeNull();
  });

  describe('a linked close whose close reached the venue with its answer lost (#13978)', () => {
    async function placedUnheard() {
      await approveAgent();
      await outside(seller, { symbol: SYM, side: 'sell', type: 'limit', amount: a('1'), price: a('100'), timeInForce: 'GTC' });
      const made = await s.create(person, req({ kind: 'oto', side: 'buy', entryPrice: '100', entryTif: 'IOC', closePrice: '105' }), REGION);
      if (made.restsOn !== 'engine' || !made.entry) throw new Error('expected an entry to sign');
      await signAndSend(made.entry);
      const realSend = s.sendAsAgent.bind(s);
      s.sendAsAgent = (async (row: never, intent: never) => {
        const i = intent as { kind: string; clientOrderKey?: string };
        if (i.kind === 'place_order' && i.clientOrderKey?.endsWith(':close')) {
          await realSend(row, intent);
          return { kind: 'pending' };
        }
        return realSend(row, intent);
      }) as typeof s.sendAsAgent;
      await s.tick();
      s.sendAsAgent = realSend;
      const rowId = made.conditional.id;
      expect(store.rows.get(rowId)!.status).toBe('placing');
      expect(await order(spotKeys.leg(store.rows.get(rowId)!, 'close'))).toMatchObject({ status: 'open' });
      return { rowId, realSend };
    }

    it('a cancel the venue refuses while the close still rests keeps the row cancelling, never cancelled', async () => {
      const { rowId, realSend } = await placedUnheard();
      s.sendAsAgent = (async (row: never, intent: never) =>
        (intent as { kind: string }).kind === 'cancel_order'
          ? { kind: 'refused', detail: 'TEST: the venue no longer lists the agent key' }
          : realSend(row, intent)) as typeof s.sendAsAgent;
      expect(await s.cancel(person, rowId)).toMatchObject({ status: 'cancelling' });
      await s.tick();
      expect(store.rows.get(rowId)!.status).toBe('cancelling');
      s.sendAsAgent = realSend;
      await s.tick();
      expect(store.rows.get(rowId)!.status).toBe('cancelled');
      expect((await order(spotKeys.leg(store.rows.get(rowId)!, 'close')))?.status).not.toBe('open');
    });
  });

  it('a linked close whose close reached the venue with its answer lost, then frozen, leaves no order resting on the venue (#13978)', async () => {
    await approveAgent();
    await outside(seller, { symbol: SYM, side: 'sell', type: 'limit', amount: a('1'), price: a('100'), timeInForce: 'GTC' });
    const made = await s.create(person, req({ kind: 'oto', side: 'buy', entryPrice: '100', entryTif: 'IOC', closePrice: '105' }), REGION);
    if (made.restsOn !== 'engine' || !made.entry) throw new Error('expected an entry to sign');
    await signAndSend(made.entry);
    const rowId = made.conditional.id;
    const realSend = s.sendAsAgent.bind(s);
    s.sendAsAgent = (async (row: never, intent: never) => {
      const i = intent as { kind: string; clientOrderKey?: string };
      if (i.kind === 'place_order' && i.clientOrderKey?.endsWith(':close')) {
        await realSend(row, intent);
        return { kind: 'pending' };
      }
      return realSend(row, intent);
    }) as typeof s.sendAsAgent;
    await s.tick();
    s.sendAsAgent = realSend;
    expect(store.rows.get(rowId)!.status).toBe('placing');
    freeze.frozenUsers.add(USER);
    await s.applySelfFreeze(USER, null).catch(() => undefined);
    await s.tick();
    await s.applySelfFreeze(USER, null);
    const row = store.rows.get(rowId)!;
    expect(row.status).toBe('cancelled');
    expect((await order(spotKeys.leg(row, 'close')))?.status).not.toBe('open');
  });

  it.each([
    ['its cancel of the close', 'cancel_order'],
    ['the close it placed', 'place_order'],
  ] as const)(
    "a linked close cancelled while two engine passes run, the venue's answer to %s lost, leaves no order resting on the venue (#13978)",
    async (_what, lost) => {
      await approveAgent();
      await outside(seller, { symbol: SYM, side: 'sell', type: 'limit', amount: a('1'), price: a('100'), timeInForce: 'GTC' });
      const made = await s.create(person, req({ kind: 'oto', side: 'buy', entryPrice: '100', entryTif: 'IOC', closePrice: '105' }), REGION);
      if (made.restsOn !== 'engine' || !made.entry) throw new Error('expected an entry to sign');
      await signAndSend(made.entry);
      const rowId = made.conditional.id;
      const closeOf = async () => (await order(spotKeys.leg(store.rows.get(rowId)!, 'close')).catch(() => null))?.status ?? null;
      const neverCancelledWhileResting = async () => {
        if (store.rows.get(rowId)!.status === 'cancelled') expect(await closeOf()).not.toBe('open');
      };
      const other = engine();
      let interleaved = false;
      let lostAnswers = 0;
      for (const worker of [s, other]) {
        const realSend = worker.sendAsAgent.bind(worker);
        worker.sendAsAgent = (async (row: never, intent: never) => {
          const i = intent as { kind: string; clientOrderKey?: string };
          const close = i.clientOrderKey?.endsWith(':close') === true;
          if (worker === s && !interleaved && i.kind === 'place_order' && close) {
            interleaved = true;
            await s.cancel(person, rowId);
            await other.tick();
            await neverCancelledWhileResting();
          }
          if (i.kind === lost && close && lostAnswers === 0 && (lost === 'cancel_order' || worker === s)) {
            if (lost === 'place_order') await realSend(row, intent);
            lostAnswers += 1;
            return { kind: 'pending' };
          }
          return realSend(row, intent);
        }) as typeof s.sendAsAgent;
      }
      await s.tick();
      expect(lostAnswers).toBe(1);
      await neverCancelledWhileResting();
      await other.tick();
      await s.tick();
      expect(await closeOf()).not.toBeNull();
      expect(await closeOf()).not.toBe('open');
      expect(store.rows.get(rowId)!.status).toBe('cancelled');
    },
  );

  describe('a linked close cancelled while its close is placing, with a second fault on top (#14007)', () => {
    async function filledEntry() {
      await approveAgent();
      await outside(seller, { symbol: SYM, side: 'sell', type: 'limit', amount: a('1'), price: a('100'), timeInForce: 'GTC' });
      const made = await s.create(person, req({ kind: 'oto', side: 'buy', entryPrice: '100', entryTif: 'IOC', closePrice: '105' }), REGION);
      if (made.restsOn !== 'engine' || !made.entry) throw new Error('expected an entry to sign');
      await signAndSend(made.entry);
      return made.conditional.id;
    }
    const closeOf = async (rowId: string) => (await order(spotKeys.leg(store.rows.get(rowId)!, 'close')).catch(() => null))?.status ?? null;
    const isClose = (key: unknown) => String(key).endsWith(':close');

    it('1: a stopped key refuses worker B while worker A still holds the signer; A sends after B ended the row, its answer lost: nothing rests', async () => {
      const rowId = await filledEntry();
      const other = engine();
      const realSubmit = door.submit.bind(door);
      let interleaved = false;
      door.submit = (async (...args: Parameters<typeof door.submit>) => {
        if (!interleaved && isClose(args[1])) {
          interleaved = true;
          expect((await door.orderByKey(person, String(args[1]))).state).toBe('not_sent');
          await s.cancel(person, rowId);
          await other.revokeAgent(person, owner);
          await other.tick();
          const sent = await realSubmit(...args);
          return { ...sent, outcome: { definite: false, reason: 'connection_lost' } };
        }
        return realSubmit(...args);
      }) as typeof door.submit;
      await s.tick();
      door.submit = realSubmit;
      expect(interleaved).toBe(true);
      await other.tick();
      await s.tick();
      expect(store.rows.get(rowId)!.status).toBe('cancelled');
      expect(await closeOf(rowId)).not.toBe('open');
    });

    it.each(['cancel', 'freeze'] as const)(
      "2: a crash after the close is signed and stored, before it is sent, then a %s: nothing is sent, the row reads cancelling until the close's nonce window closes, then cancelled",
      async (how) => {
        const rowId = await filledEntry();
        const realSign = actions.signOnce.bind(actions);
        let crashed = false;
        actions.signOnce = (async (...args: Parameters<typeof actions.signOnce>) => {
          const signed = await realSign(...args);
          if (!crashed && isClose(args[1])) {
            crashed = true;
            throw new Error('TEST: the worker stops after the signature is stored, before it is sent');
          }
          return signed;
        }) as typeof actions.signOnce;
        await s.tick();
        actions.signOnce = realSign;
        expect(crashed).toBe(true);
        expect(store.rows.get(rowId)!.status).toBe('placing');
        const closeKey = spotKeys.leg(store.rows.get(rowId)!, 'close');
        expect((await door.orderByKey(person, closeKey)).state).toBe('unknown');
        if (how === 'cancel') expect(await s.cancel(person, rowId)).toMatchObject({ status: 'cancelling' });
        else {
          freeze.frozenUsers.add(USER);
          await expect(s.applySelfFreeze(USER, null)).rejects.toThrow(/cancel pending/);
        }
        await s.tick();
        await s.tick();
        expect((await door.orderByKey(person, closeKey)).state).toBe('unknown');
        expect(await closeOf(rowId)).toBeNull();
        expect(store.rows.get(rowId)!.status).toBe('cancelling');
        const expiresAtMs = (await actions.find(USER, closeKey))!.prepared.expiresAtMs!;
        expect(expiresAtMs).toBeGreaterThan(TEST_NOW_MS);
        doorAhead = expiresAtMs - TEST_NOW_MS;
        await s.tick();
        expect(store.rows.get(rowId)!.status).toBe('cancelling');
        doorAhead = expiresAtMs + 11 * 60 * 1000 - TEST_NOW_MS;
        await s.tick();
        expect(store.rows.get(rowId)!.status).toBe('cancelled');
        expect(await door.orderByKey(person, closeKey)).toMatchObject({ state: 'refused', refusal: { code: 'nonce_rejected' } });
        expect(await closeOf(rowId)).toBeNull();
      },
    );

    it('the CI review on #13982: a cancel recorded while the close is only prepared, the worker holding it gone: the close is never sent', async () => {
      const rowId = await filledEntry();
      const realSubmit = door.submit.bind(door);
      door.submit = (async (...args: Parameters<typeof door.submit>) => {
        if (isClose(args[1])) {
          await s.cancel(person, rowId);
          throw new Error('TEST: the worker holding the prepared close stops before it sends');
        }
        return realSubmit(...args);
      }) as typeof door.submit;
      await s.tick();
      door.submit = realSubmit;
      expect(store.rows.get(rowId)!.status).toBe('placing');
      await s.tick();
      expect(store.rows.get(rowId)!.status).toBe('cancelled');
      expect((await door.orderByKey(person, spotKeys.leg(store.rows.get(rowId)!, 'close'))).state).toBe('refused');
      await s.tick();
      expect(await closeOf(rowId)).toBeNull();
    });

    it.each(['cancel', 'freeze'] as const)(
      '3: a %s that loses to the close being placed reads the row again and cancels the close resting on the venue',
      async (how) => {
        const rowId = await filledEntry();
        const realSend = s.sendAsAgent.bind(s);
        s.sendAsAgent = (async (row: never, intent: never) => {
          if (isClose((intent as { clientOrderKey?: string }).clientOrderKey)) throw new Error('TEST: the worker stops');
          return realSend(row, intent);
        }) as typeof s.sendAsAgent;
        await s.tick();
        s.sendAsAgent = realSend;
        expect(store.rows.get(rowId)!.status).toBe('placing');
        const other = engine();
        let raced = false;
        if (how === 'cancel') {
          const realMove = store.move.bind(store);
          store.move = (async (...args: Parameters<typeof store.move>) => {
            if (!raced && args[1] === 'placing' && args[2] === 'placing') {
              raced = true;
              await other.tick();
            }
            return realMove(...args);
          }) as typeof store.move;
          const view = await s.cancel(person, rowId);
          store.move = realMove;
          expect(view.id).toBe(rowId);
        } else {
          const realList = store.listForUser.bind(store);
          store.listForUser = (async (...args: Parameters<typeof store.listForUser>) => {
            const rows = await realList(...args);
            if (!raced) {
              raced = true;
              await other.tick();
              freeze.frozenUsers.add(USER);
            }
            return rows;
          }) as typeof store.listForUser;
          await s.applySelfFreeze(USER, null);
          store.listForUser = realList;
        }
        expect(raced).toBe(true);
        expect(store.rows.get(rowId)!.status).toBe('fired');
        expect(await closeOf(rowId)).not.toBeNull();
        expect(await closeOf(rowId)).not.toBe('open');
      },
    );
  });

  it('list() parallelizes view() with bounded concurrency, deduplicates lastPrice per symbol, and preserves exact row order', async () => {
    await approveAgent();
    const createdIds: string[] = [];
    for (let i = 0; i < 6; i += 1) {
      const made = await s.create(
        person,
        {
          owner,
          kind: 'stop_limit',
          symbol: SYM,
          side: 'sell',
          quantity: '0.1',
          triggerPrice: String(90 - i),
          limitPrice: String(89 - i),
          clientOrderId: id('par-list'),
        },
        REGION,
      );
      if (made.restsOn !== 'engine') throw new Error('expected the engine');
      createdIds.push(made.conditional.id);
    }
    const orderedRows = await store.listForOwner(USER, owner);
    const expectedIds = orderedRows.map((r) => r.id);
    expect(expectedIds).toHaveLength(6);

    const venue = await door.venue();
    const realTrades = venue.trades!.bind(venue);
    let tradeCalls = 0;
    venue.trades = async (...args) => {
      tradeCalls += 1;
      await Promise.resolve();
      return realTrades(...args);
    };

    const realOrderOf = s.orderOf.bind(s);
    let inFlight = 0;
    let peakInFlight = 0;
    // Also place 3 entry-bearing orders so orderOf runs concurrently across list().
    const bracketIds: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const made = await s.create(
        person,
        {
          owner,
          kind: 'oto',
          symbol: SYM,
          side: 'buy',
          quantity: '0.1',
          entryPrice: String(80 - i),
          closePrice: String(110 + i),
          clientOrderId: id('par-oto'),
        },
        REGION,
      );
      if (made.restsOn !== 'engine') throw new Error('expected the engine');
      bracketIds.push(made.conditional.id);
    }
    const allExpectedIds = (await store.listForOwner(USER, owner)).map((r) => r.id);
    expect(allExpectedIds).toHaveLength(9);
    expect(bracketIds).toHaveLength(3);

    s.orderOf = async (row, key) => {
      inFlight += 1;
      peakInFlight = Math.max(peakInFlight, inFlight);
      await Promise.resolve();
      try {
        return await realOrderOf(row, key);
      } finally {
        inFlight -= 1;
      }
    };
    try {
      tradeCalls = 0;
      const listed = await s.list(person, owner);
      expect(listed.map((v) => v.id)).toEqual(allExpectedIds);
      expect(tradeCalls).toBe(1);
      expect(peakInFlight).toBeGreaterThan(1);
      expect(peakInFlight).toBeLessThanOrEqual(8);
    } finally {
      s.orderOf = realOrderOf;
      venue.trades = realTrades;
    }
  });
});

describe('conditional spot orders against the real practice exchange (project-state#5683)', { timeout: 60_000 }, () => {
  const HYPE_COINS: readonly ListedCoin[] = [
    { coin: 'HYPE', dex: null, szDecimals: 2, maxLeverage: 10, onlyIsolated: false, marginTiers: [{ from: '0', maxLeverage: 10 }] },
  ];
  const SPOT = 'HYPE-USDC';

  async function setupPractice() {
    let clockMs = TEST_NOW_MS;
    const practiceStore = new PracticeStore(':memory:');
    const practice = new PracticeVenue({
      id: 'practice',
      displayName: 'Practice',
      appEnv: 'test',
      chainId: 421_614,
      deposit: null,
      clock: () => new Date(clockMs),
      store: practiceStore,
      markets: HYPE_COINS,
      start: a('100000'),
      addresses: null,
      history: {
        candles: async () => [],
        candlesSoFar: async ({ endMs }) => ({ rows: [], wholeToMs: endMs }),
        fundingHistory: async () => [],
        wideBook: async ({ coin }) => ({ coin, timeMs: clockMs, bids: [], asks: [] }),
      },
    });
    const setMarket = (bid: string, ask: string, last: string, tradeId: string) => {
      practice.onBook({
        coin: 'HYPE',
        timeMs: clockMs,
        bids: [{ px: bid, sz: '500' }],
        asks: [{ px: ask, sz: '500' }],
      });
      practice.onPrices({
        coin: 'HYPE',
        mark: last,
        oracle: last,
        dayOpen: last,
        funding: null,
        openInterest: null,
        dayBaseVolume: null,
        dayVolume: null,
      });
      practice.onTrades('HYPE', [{ id: tradeId, px: last, sz: '1', takerSide: 'sell', timeMs: clockMs }]);
    };
    setMarket('99.5', '100', '100', 'tr-init');

    let submitInterceptor:
      ((prepared: PreparedVenueAction, next: () => ReturnType<PracticeVenue['submit']>) => ReturnType<PracticeVenue['submit']>) | null =
      null;
    const wrappedVenue = new Proxy(practice, {
      get(target, prop, receiver) {
        if (prop === 'submit') {
          return async (prepared: PreparedVenueAction, sig: Parameters<PracticeVenue['submit']>[1]) => {
            const run = () => target.submit(prepared, sig);
            return submitInterceptor ? submitInterceptor(prepared, run) : run();
          };
        }
        const value = Reflect.get(target, prop, receiver) as unknown;
        return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
      },
    });

    const listings = new MemoryVenueListingStore();
    await listings.appendListing({
      venueId: 'practice',
      symbol: SPOT,
      version: 1,
      change: 'listing',
      opensAt: new Date('2026-01-01T00:00:00.000Z'),
      delistsAt: null,
      routing: 'show',
      approvalId: `test-stack-listing:practice:${SPOT}`,
      proposerId: 'TEST fixture',
      approverId: 'TEST fixture approval',
      executorId: 'TEST fixture',
      reason: 'TEST fixture listing',
      recordedAt: new Date('2026-01-01T00:00:00.000Z'),
    });
    const actionStore = new InMemoryPreparedActionStore();
    const door = new UserVenueDoor({
      connect: async () => wrappedVenue,
      appEnv: 'test',
      store: actionStore,
      stepUp: { check: async () => ({ ok: true }) } as never,
      builder: { address: BUILDER, feeBps: a('1') },
      listings: new StoreVenueRoutingGate(listings),
      ordersPageMax: 100,
      slippageCapBps: 500,
      closeSlippageBps: 1000,
      spreadLimitBps: 5000,
      now: () => new Date(clockMs),
    } as never);
    const freeze = new MemoryFreezeRead();
    const condStore = new InMemorySpotConditionalStore();
    const cond = new VenueSpotConditionals({
      door,
      store: condStore,
      keySeed: SEED,
      liveTier: async () => 'basic',
      freeze,
      now: () => new Date(clockMs),
    });

    const signAndSend = async (prepared: { actionKey: string; prepared: PreparedVenueAction }) => {
      return door.submit(person, prepared.actionKey, await signedHere.sign(wallet, prepared.prepared));
    };

    // Approve builder fee + agent and buy 10 HYPE spot so the account holds extra free HYPE alongside the OCO.
    expect(
      (
        await signAndSend(
          await door.prepare(person, {
            owner,
            signer: { role: 'owner', address: owner },
            intent: { kind: 'approve_builder_fee', builder: BUILDER, maxFeeBps: a('1') },
            actionKey: `builder-fee:${owner}:practice`,
          }),
        )
      ).outcome,
    ).toMatchObject({ accepted: true });
    expect((await signAndSend(await cond.prepareAgent(person, owner))).outcome).toMatchObject({ accepted: true });
    const buyPrep = await door.prepare(person, {
      owner,
      signer: { role: 'owner', address: owner },
      intent: {
        kind: 'place_order',
        symbol: SPOT,
        side: 'buy',
        type: 'limit',
        amount: a('10'),
        price: a('100'),
        timeInForce: 'IOC',
        reduceOnly: false,
        clientOrderKey: `order:${owner}:seed-hype-${clockMs}`,
        builderFee: null,
      },
    });
    expect((await signAndSend(buyPrep)).outcome).toMatchObject({ accepted: true, order: { filled: a('10') } });
    const acct: UserVenueAccount = { venueId: 'practice', owner, subAccount: null };
    return {
      practice,
      practiceStore,
      actionStore,
      door,
      condStore,
      cond,
      freeze,
      acct,
      setMarket,
      signAndSend,
      advance: (ms: number) => {
        clockMs += ms;
      },
      setSubmitInterceptor: (fn: typeof submitInterceptor) => {
        submitInterceptor = fn;
      },
    };
  }

  // Catches: OCO fire() placing the stop leg while the take-profit order is still live on the exchange after a refused cancel,
  // allowing both legs to execute (2x quantity) and never retrying the refused cancel.
  it('OCO does not place its stop while the take profit is still live after a refused cancel, then retries the cancel and fires once', async () => {
    const env = await setupPractice();
    try {
      const made = await env.cond.create(
        person,
        {
          owner,
          kind: 'oco',
          symbol: SPOT,
          side: 'sell',
          quantity: '2',
          takeProfitPrice: '110',
          triggerPrice: '95',
          limitPrice: '94',
          clientOrderId: 'oco-refused-cancel',
        },
        REGION,
      );
      if (made.restsOn !== 'engine') throw new Error('expected engine OCO');
      const rowId = made.conditional.id;
      expect(made.conditional.failure).toBeNull();
      expect((await env.practice.openOrders(env.acct)).value).toHaveLength(1);

      // First cancel is refused; second cancel (:retry:2) loses its reply before reaching the venue; third tick must reuse :retry:2.
      let cancelCalls = 0;
      env.setSubmitInterceptor(async (prepared, next) => {
        if (prepared.intent.kind === 'cancel_order') {
          cancelCalls += 1;
          if (cancelCalls === 1) {
            return {
              definite: true,
              accepted: false,
              refusal: { venueId: 'practice', code: 'venue_rejected', detail: 'TEST: transient cancel refusal' },
              asOf: new Date(TEST_NOW_MS),
            };
          }
          if (cancelCalls === 2) {
            return { definite: false, reason: 'connection_lost' };
          }
        }
        return next();
      });

      env.advance(1_000);
      env.setMarket('93.5', '94.5', '94', 'tr-trigger');
      await env.cond.tick();

      // TP is STILL open on the practice exchange: the stop MUST NOT have been placed yet!
      const openAfterRefusal = (await env.practice.openOrders(env.acct)).value;
      const fillsAfterRefusal = (await env.practice.fills(env.acct, new Date(0))).value.filter((f) => f.side === 'sell');
      expect(openAfterRefusal).toHaveLength(1);
      expect(fillsAfterRefusal).toHaveLength(0);
      expect(env.condStore.rows.get(rowId)?.failure).toBeNull();
      expect(env.condStore.rows.get(rowId)?.status).toBe('firing');

      // Tick 2 allocates :retry:2 whose reply is lost (does NOT place stop yet).
      env.advance(1_000);
      await env.cond.tick();
      expect((await env.practice.openOrders(env.acct)).value).toHaveLength(1);
      expect(env.condStore.rows.get(rowId)?.status).toBe('firing');

      // Tick 3 reuses :retry:2 (never allocates :retry:3), confirms TP canceled, and fires the stop once.
      env.advance(1_000);
      await env.cond.tick();

      const row = env.condStore.rows.get(rowId)!;
      const cancelKeys = (await env.actionStore.listByPrefix(USER, `cancel:${spotKeys.leg(row, 'tp')}`)).map((r) => r.businessKey).sort();
      expect(cancelKeys).toEqual([`cancel:${spotKeys.leg(row, 'tp')}`, `cancel:${spotKeys.leg(row, 'tp')}:retry:2`]);

      const openAfterRetry = (await env.practice.openOrders(env.acct)).value;
      const sellOrders = (await env.practice.orderHistory(env.acct)).value.filter((r) => r.order.side === 'sell');
      expect(row.status).toBe('fired');
      expect(openAfterRetry).toHaveLength(1); // the fired stop limit at 94 rests on book (bid is 93.5)
      expect(sellOrders.filter((r) => r.order.status === 'canceled')).toHaveLength(1); // TP canceled
      expect(sellOrders.filter((r) => r.order.status === 'open')).toHaveLength(1); // stop open

      // Self-freeze after the OCO stop-limit has fired cancels the resting fired limit order too.
      env.freeze.frozenUsers.add(USER);
      await env.cond.applySelfFreeze(USER, null);
      expect((await env.practice.openOrders(env.acct)).value).toHaveLength(0);
    } finally {
      env.practiceStore.close();
    }
  });

  // Catches: OCO stuck firing forever when the agent key was removed at the venue before trigger.
  it('OCO fails with a clear reason and leaves take profit resting when the agent permission was removed before trigger', async () => {
    const env = await setupPractice();
    try {
      const made = await env.cond.create(
        person,
        {
          owner,
          kind: 'oco',
          symbol: SPOT,
          side: 'sell',
          quantity: '2',
          takeProfitPrice: '110',
          triggerPrice: '95',
          limitPrice: '94',
          clientOrderId: 'oco-agent-removed',
        },
        REGION,
      );
      if (made.restsOn !== 'engine') throw new Error('expected engine OCO');
      const rowId = made.conditional.id;
      const agent = await env.cond.agent(person, owner);
      // Owner revokes the agent directly on the venue before the stop triggers.
      const revokePrep = await env.door.prepare(person, {
        owner,
        signer: { role: 'owner', address: owner },
        intent: { kind: 'revoke_agent', agentAddress: agent.agentAddress! },
        actionKey: `revoke:${owner}:oco-agent-removed`,
      });
      expect((await env.signAndSend(revokePrep)).outcome).toMatchObject({ accepted: true });

      env.advance(1_000);
      env.setMarket('93.5', '94.5', '94', 'tr-trigger-revoked');
      await env.cond.tick();

      const row = env.condStore.rows.get(rowId)!;
      expect(row.status).toBe('failed');
      expect(row.failure).toMatch(/agent permission.*take profit was left resting/i);
      expect((await env.practice.openOrders(env.acct)).value).toHaveLength(1);
      expect(await env.door.stored(person, spotKeys.fire(row))).toBeNull();
    } finally {
      env.practiceStore.close();
    }
  });

  // Catches: finishCancel omitting spotKeys.fire(row), leaving a fired stop-limit order resting live on the exchange after self-freeze.
  it('self-freeze while firing cancels a fired limit order already resting on the practice exchange', async () => {
    const env = await setupPractice();
    try {
      const made = await env.cond.create(
        person,
        {
          owner,
          kind: 'stop_limit',
          symbol: SPOT,
          side: 'sell',
          quantity: '2',
          triggerPrice: '95',
          limitPrice: '95',
          clientOrderId: 'stop-freeze-firing',
        },
        REGION,
      );
      if (made.restsOn !== 'engine') throw new Error('expected engine stop_limit');
      const rowId = made.conditional.id;

      // Trigger fires stop_limit at 95 (bid is 93.5 so it rests open on the practice exchange), but reply is lost so row stays firing.
      let loseFireReply = true;
      env.setSubmitInterceptor(async (prepared, next) => {
        const res = await next();
        if (loseFireReply && prepared.intent.kind === 'place_order') {
          loseFireReply = false;
          return { definite: false, reason: 'connection_lost' };
        }
        return res;
      });
      env.advance(1_000);
      env.setMarket('93.5', '94.5', '94', 'tr-fire-lost');
      await env.cond.tick();

      expect(env.condStore.rows.get(rowId)?.failure).toBeNull();
      expect(env.condStore.rows.get(rowId)?.status).toBe('firing');
      expect((await env.practice.openOrders(env.acct)).value).toHaveLength(1);

      // Self-freeze must cancel the fired resting limit order before marking the conditional cancelled.
      env.freeze.frozenUsers.add(USER);
      await env.cond.applySelfFreeze(USER, null);
      expect(env.condStore.rows.get(rowId)?.status).toBe('cancelled');
      expect((await env.practice.openOrders(env.acct)).value).toHaveLength(0);
    } finally {
      env.practiceStore.close();
    }
  });
});
