/** A large order over time on an exchange that holds a stop for each piece, as on Hyperliquid: our real engine and its real key, over the line. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { formatAmount, parseAmount } from '@intafaced/ledger-client/money';
import { VenueRefusalError, venueClientOrderId, type UserVenueAccount, type UserVenueOrder } from '@intafaced/venue-contracts';
import { NO_PAUSES } from '../controls/platform-pauses.js';
import { MemoryFreezeRead } from '../quant/live-run/ports.js';
import { InMemoryServerAgentKeyStore } from './server-agent-keys.js';
import { InMemorySpotConditionalStore } from './spot-conditional-store.js';
import { VenueSpotConditionals } from './spot-conditionals.js';
import { pieceKeys } from './spread.js';
import { ethPerp, TestVenueDoor } from './test-venue-door.testkit.js';
import { InMemoryVenueAlgoStore } from './venue-algo-store.js';
import { VenueAlgoOrders } from './venue-algo.js';
import { requestLane } from './venue-lane.js';
import type { UserVenueDoor } from './user-venue-door.js';

const a = parseAmount;
const ETH = 'ETH-PERP';
const REGION = 'SG';
let kit: TestVenueDoor;
let door: UserVenueDoor;
let agent: VenueSpotConditionals;
let store: InMemoryVenueAlgoStore;
let engine: () => VenueAlgoOrders;
let paused = false;
beforeEach(async () => {
  paused = false;
  kit = await TestVenueDoor.start();
  kit.sim.declareExitsWithEntry(true);
  kit.sim.setMarketLimits(ETH, { minOrderNotional: a('10') });
  kit.sim.setMark(ETH, a('3000'));
  const now = () => new Date(kit.clock);
  store = new InMemoryVenueAlgoStore();
  door = kit.door({ stopSpreads: (exit) => engine().stopSpreads(exit) });
  agent = new VenueSpotConditionals({
    door,
    store: new InMemorySpotConditionalStore(),
    keys: new InMemoryServerAgentKeyStore(),
    keySeed: 'intafaced unit TEST seed of a spread',
    liveTier: async () => 'basic',
    freeze: new MemoryFreezeRead(),
    now,
  });
  engine = () =>
    new VenueAlgoOrders({
      door,
      store,
      agent,
      closeSlippageBps: 1000,
      pauses: { snapshot: async () => (paused ? { ...NO_PAUSES, symbols: new Set([ETH]) } : NO_PAUSES), symbolPausedMs: async () => 0 },
      now,
    });
  const asked = await agent.prepareAgent(kit.principal, kit.owner);
  await door.submit(kit.principal, asked.actionKey, await kit.sign(asked.prepared, kit.wallet));
});
afterEach(() => {
  vi.restoreAllMocks();
  return kit.stop();
});

const start = (over: { stop?: string } = { stop: '2850' }) =>
  engine().startSpread(
    kit.principal,
    {
      owner: kit.owner,
      symbol: ETH,
      side: 'buy',
      totalQty: '0.1',
      minutes: 5,
      vary: false,
      slipBps: 50,
      clientAlgoId: 'by-piece',
      ...over,
    },
    REGION,
  );
/** Every look starts from what was written down, as after a restart. */
const later = async (ms = 31_000) => {
  kit.setClock(kit.clock + ms);
  await engine().tick();
};
const stops = async () =>
  (await kit.sim.openOrders(kit.account)).value.map(
    (o) => `${o.side} ${formatAmount(o.remaining)} at ${o.trigger && formatAmount(o.trigger.price)}`,
  );
const held = async () => formatAmount((await kit.sim.positions(kit.account)).value.find((p) => p.symbol === ETH)?.size ?? 0n);
const row = async (id: string) => store.get(kit.principal.userId, id);
const PIECE = 'sell 0.01 at 2850';

// Catches: a piece that leaves without its stop, or twice because its answer was lost; and an order that buys more than was confirmed.
it('brings a stop with every piece, sends one whose answer was lost only once, and ends at the whole size', async () => {
  const id = await start();
  kit.wire = 'answer lost';
  await later(0);
  kit.wire = 'through';
  expect([await held(), await stops()]).toEqual(['0.01', [PIECE]]);
  await later(1_000);
  expect([await held(), await stops()]).toEqual(['0.01', [PIECE]]);
  for (let piece = 2; piece <= 10; piece += 1) await later();
  await later();
  expect([await held(), await stops()]).toEqual(['0.1', Array(10).fill(PIECE)]);
  expect(await row(id)).toMatchObject({ status: 'completed', nextSlice: 10, failure: null });
  const [shown] = (await engine().spreads(kit.principal, kit.owner)).orders;
  expect(shown).toMatchObject({ filled: '0.1', stop: '2850', sent: 10, status: 'completed' });
  const fills = (await kit.sim.fills(kit.account, new Date(0))).value;
  expect(fills.map((one) => one.builderFee > 0n)).toEqual(Array(10).fill(true));
  kit.sim.setMark(ETH, a('2849'));
  expect([await held(), await stops()]).toEqual(['0', []]);
});

/** The exchange can't be asked, so nothing leaves, until `back`. Then each piece says in which lane it went. */
const away = () => {
  const prepare = door.prepare.bind(door);
  const lanes: unknown[] = [];
  const tried = vi.spyOn(door, 'prepare').mockImplementation(async () => {
    throw new VenueRefusalError({ venueId: kit.sim.venue.id, code: 'venue_down', detail: "TEST the box's share is spent" });
  });
  const back = () =>
    void tried.mockImplementation((...asked) => {
      lanes.push(requestLane());
      return prepare(...asked);
    });
  return { tried, back, lanes };
};

// Catches: a large order that ends after one piece because the exchange couldn't be asked for a moment, or the same piece sent twice after that.
it('goes on with a piece that could not leave, once, and ends at the whole size', async () => {
  const id = await start();
  await later(0);
  const { tried, back, lanes } = away();
  await later();
  await later();
  expect([await held(), (await row(id))?.status, tried.mock.calls.length]).toEqual(['0.01', 'active', 2]);
  back();
  await later();
  expect([await held(), await stops()]).toEqual(['0.02', [PIECE, PIECE]]);
  for (let piece = 3; piece <= 10; piece += 1) await later();
  await later();
  expect([await held(), await stops()]).toEqual(['0.1', Array(10).fill(PIECE)]);
  expect(await row(id)).toMatchObject({ status: 'completed', nextSlice: 10, failure: null });
  // Without a lane a piece waits behind our own background work, and that is what held it back on the test network.
  expect(lanes).toEqual(Array(9).fill('order'));
});

// Catches: a piece that waited and then buys back in, and all the others behind it, after the stop got somebody out or they took it off themselves.
it.each([
  ['the exchange was away', 'fired'],
  ['the exchange was away', 'taken off'],
  ['we restarted', 'fired'],
] as const)('sends nothing more when %s while its stop was %s', async (why, how) => {
  const id = await start();
  await later(0);
  const gone = why === 'the exchange was away' ? away() : null;
  if (gone) await later();
  else {
    const at = await row(id);
    if (at) await store.update(at, { status: 'sending' }, new Date(kit.clock));
  }
  if (how === 'fired') {
    kit.sim.setMark(ETH, a('2840'));
    kit.sim.setMark(ETH, a('3000'));
  } else kit.stands({ kind: 'cancel_order', symbol: ETH, clientOrderKey: pieceKeys({ owner: kit.owner, clientKey: 'by-piece' }, 0).stop });
  const before = await held();
  gone?.back();
  for (let looks = 0; looks < 4; looks += 1) await later();
  expect([await held(), await stops(), (await row(id))?.failure]).toEqual([before, [], 'stop-ended']);
});

// Catches: pieces that go on buying after the stop got somebody out, or after they took it off themselves.
it.each(['fired', 'taken off'] as const)('sends nothing more once its stop was %s', async (how) => {
  const id = await start();
  await later(0);
  await later();
  if (how === 'fired') {
    kit.sim.setMark(ETH, a('2840'));
    kit.sim.setMark(ETH, a('3000'));
  } else kit.stands({ kind: 'cancel_order', symbol: ETH, clientOrderKey: pieceKeys({ owner: kit.owner, clientKey: 'by-piece' }, 1).stop });
  const before = await held();
  await later();
  await later();
  expect([await held(), (await row(id))?.failure]).toEqual([before, 'stop-ended']);
  expect(await stops()).toEqual(how === 'fired' ? [] : [PIECE]);
});

/** What the exchange says about this one order is another answer until `mockRestore`. */
const says = (key: string, instead: (order: UserVenueOrder | null) => UserVenueOrder | null) => {
  const real = door.venue.bind(door);
  const named = venueClientOrderId(kit.sim.venue.id, key);
  return vi.spyOn(door, 'venue').mockImplementation(async () => {
    const venue = await real();
    const orderByClientId = async (account: UserVenueAccount, asked: string) => {
      const read = await venue.orderByClientId(account, asked);
      return asked === named ? { ...read, value: instead(read.value) } : read;
    };
    return new Proxy(venue, { get: (target, prop) => (prop === 'orderByClientId' ? orderByClientId : Reflect.get(target, prop)) });
  });
};
const keysOf = (piece: number) => pieceKeys({ owner: kit.owner, clientKey: 'by-piece' }, piece);

// Catches: reporting an older stop at the same price after a restart or while the newest fill is missing.
it('names the stop that controls the next piece, only while the fill proves which one it is', async () => {
  const id = await start();
  const read = async () => (await engine().spreads(kit.principal, kit.owner)).orders[0]?.monitoredStopId;
  const named = (index: number) => venueClientOrderId(kit.sim.venue.id, keysOf(index).stop);
  await later(0);
  expect(await read()).toBe(named(0));
  await later();
  expect(await stops()).toEqual([PIECE, PIECE]);
  expect(await read()).toBe(named(1));
  const venue = await door.venue();
  const fills = await venue.fills(kit.account, new Date(0));
  const earlier = fills.value.filter((fill) => fill.venueClientOrderId === venueClientOrderId(kit.sim.venue.id, keysOf(0).entry));
  expect(earlier).toHaveLength(1);
  vi.spyOn(door, 'venue').mockResolvedValue(venue);
  const next = { ...earlier[0]!, venueClientOrderId: venueClientOrderId(kit.sim.venue.id, keysOf(2).entry) };
  vi.spyOn(venue, 'fills')
    .mockResolvedValueOnce({ ...fills, value: earlier })
    .mockResolvedValueOnce({ ...fills, value: [...fills.value, next] });
  expect(await read()).toBeUndefined();
  expect(await read()).toBeUndefined();
  kit.stands({ kind: 'cancel_order', symbol: ETH, clientOrderKey: keysOf(1).stop });
  expect(await read()).toBe(named(1));
  await later();
  expect((await row(id))?.failure).toBe('stop-ended');
  expect(await read()).toBeNull();
  expect(await stops()).toEqual([PIECE]);
});

// Catches: a piece that filled, whose stop the exchange refused, and that is left open with nothing behind it, also when the exchange can't say yet how
// much of it filled or can't be reached for the close; or closed twice.
it.each(['at once', 'after its fill is known', 'after a close that could not leave'] as const)(
  'closes what filled without its stop again, once, and ends: %s',
  async (when) => {
    const id = await start();
    const unknown = when === 'after its fill is known' ? says(keysOf(0).entry, () => null) : null;
    let away = when === 'after a close that could not leave';
    const send = agent.sendAsAgent.bind(agent);
    vi.spyOn(agent, 'sendAsAgent').mockImplementation(async (one, intent, opts) => {
      if (intent.kind === 'place_order' && away) return { kind: 'not_sent', detail: 'TEST the exchange is away' };
      const answer = await send(one, intent, opts);
      if (intent.kind !== 'place_orders' || answer.kind !== 'done') return answer;
      const { stop } = keysOf(0);
      const stands = (await kit.sim.orderByClientId(kit.account, venueClientOrderId(kit.sim.venue.id, stop))).value?.status === 'open';
      if (stands) kit.stands({ kind: 'cancel_order', symbol: ETH, clientOrderKey: stop });
      return { ...answer, order: null, bare: 'TEST the price is already past this stop' };
    });
    kit.wire = 'answer lost';
    await later(0);
    kit.wire = 'through';
    await later(1_000);
    if (when !== 'at once') {
      expect([await held(), (await row(id))?.status]).toEqual(['0.01', 'sending']);
      unknown?.mockRestore();
      away = false;
      await later(1_000);
    }
    await later();
    expect([await held(), await stops()]).toEqual(['0', []]);
    expect(await row(id)).toMatchObject({ status: 'failed', nextSlice: 1, failure: 'TEST the price is already past this stop' });
  },
);

/** Every stop is refused, and each close meets the next of these: the exchange takes only so much of it, or refuses it. After them it takes all. */
const closesMeet = (...met: (string | 'refused')[]) => {
  const closes: string[] = [];
  const send = agent.sendAsAgent.bind(agent);
  vi.spyOn(agent, 'sendAsAgent').mockImplementation(async (one, intent, opts) => {
    if (intent.kind === 'place_order') {
      closes.push(formatAmount(intent.amount));
      const how = met.shift();
      // The exchange itself refuses to close more than there is.
      return send(one, how === undefined ? intent : { ...intent, amount: a(how === 'refused' ? '1' : how) }, opts);
    }
    const answer = await send(one, intent, opts);
    if (intent.kind !== 'place_orders' || answer.kind !== 'done') return answer;
    kit.stands({ kind: 'cancel_order', symbol: ETH, clientOrderKey: keysOf(0).stop });
    return { ...answer, order: null, bare: 'TEST the price is already past this stop' };
  });
  return closes;
};

// Catches: an order that ends as settled while some of its last piece is still open with nothing behind it, and a rest that is closed twice.
it('goes on closing what a close left open, and ends only then', async () => {
  const id = await start();
  const closes = closesMeet('0.004', 'refused');
  await later(0);
  expect([await held(), (await row(id))?.status]).toEqual(['0.006', 'sending']);
  await later(1_000);
  await later(1_000);
  expect([await held(), (await row(id))?.status, closes]).toEqual(['0.006', 'sending', ['0.01', '0.006']]);
  await later(15_000);
  expect([await held(), await stops(), closes]).toEqual(['0', [], ['0.01', '0.006', '0.006']]);
  await later();
  expect(closes).toHaveLength(3);
  expect(await row(id)).toMatchObject({ status: 'failed', nextSlice: 1, failure: 'TEST the price is already past this stop' });
});

// Catches: a close that goes on for a piece that somebody closed themselves, or for one that the exchange will never close.
it.each(['closed by hand', 'never taken'] as const)('stops closing what is left once it was %s', async (how) => {
  const id = await start();
  const closes = closesMeet(...Array(100).fill('refused'));
  await later(0);
  if (how === 'closed by hand')
    await kit.send(
      door,
      ethPerp('close:mine', { side: 'sell', type: 'market', timeInForce: 'IOC', amount: a('0.01'), price: a('2990'), reduceOnly: true }),
    );
  for (let n = 0; n < 45; n += 1) await later(15_000);
  expect([await held(), (await row(id))?.status]).toEqual(how === 'closed by hand' ? ['0', 'cancelled'] : ['0.01', 'failed']);
  expect(closes.length).toBe(how === 'closed by hand' ? 1 : 41);
});

// Catches: a piece that stays open with nothing behind it, because the exchange took its stop first and refused it a moment later.
it('closes the newest piece again when its stop turns out to be refused', async () => {
  const id = await start();
  await later(0);
  kit.stands({ kind: 'cancel_order', symbol: ETH, clientOrderKey: keysOf(0).stop });
  says(keysOf(0).stop, (order) => order && { ...order, status: 'rejected' });
  await later();
  await later();
  expect([await held(), await stops()]).toEqual(['0', []]);
  expect(await row(id)).toMatchObject({ status: 'cancelled', nextSlice: 1, failure: 'stop-ended' });
});

// Catches: a piece whose answer was lost and that nobody asks about for as long as orders by themselves are paused.
it('settles a piece that is on its way although new ones are paused', async () => {
  const id = await start();
  kit.wire = 'answer lost';
  await later(0);
  kit.wire = 'through';
  paused = true;
  await later(1_000);
  await later();
  expect([await held(), await stops()]).toEqual(['0.01', [PIECE]]);
  expect(await row(id)).toMatchObject({ status: 'active', nextSlice: 1 });
});

// Catches: an order that buys back in after somebody closed the whole trade, and one that ends although they closed only half.
it('ends with a close of all of it and goes on after a close of a part', async () => {
  const id = await start();
  await later(0);
  await later();
  const close = (key: string, amount: string) =>
    kit.send(
      door,
      ethPerp(key, { side: 'sell', type: 'market', timeInForce: 'IOC', amount: a(amount), price: a('2990'), reduceOnly: true }),
    );
  expect(await close('close:part', '0.005')).toMatchObject({ accepted: true });
  expect((await row(id))?.status).toBe('active');
  expect(await close('close:all', '0.015')).toMatchObject({ accepted: true });
  await later();
  expect([await held(), (await row(id))?.status]).toEqual(['0', 'cancelled']);
});
