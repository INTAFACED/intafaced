import { expect, it } from 'vitest';
import { AddressReader, type RealFill, type RealPastOrder, type RealRecord } from '@intafaced/address-reader';
import { formatAmount, ZERO } from '@intafaced/ledger-client/money';
import { a } from '../practice.testkit.js';
import { buildScenarioFromAddress } from './from-address.js';
import { ordersStandingAt } from './orders-then.js';
import { buildPublicScenario, runTwinFutures } from './run.js';
import { BTC_ETH_COINS, buildRecordedScenarios } from './scenarios.js';
import { MINUTE_MS } from './types.js';

const PUBLIC = `0x${'5c'.repeat(20)}`;
const START = Date.parse('2026-12-24T18:15:00.000Z');
const NOW = Date.parse('2026-12-24T20:00:00.000Z');

const fill = (more: Partial<RealFill>): RealFill => ({
  id: 'f',
  orderId: '1',
  coin: 'BTC',
  side: 'buy',
  price: a('49260'),
  size: a('1.5'),
  before: ZERO,
  made: null,
  taker: true,
  fee: a('33.25'),
  feeCoin: 'USDC',
  liquidates: false,
  atMs: START - 30_000,
  ...more,
});

/** A line of `historicalOrders` in the shape Hyperliquid answered it on 27 Dec 2026. The numbers are ours. */
const line = (status: string, statusTimestamp: number, order: Record<string, unknown>) => ({
  order: {
    coin: 'BTC',
    side: 'A',
    limitPx: '45080.0',
    sz: '0.0',
    oid: 71,
    timestamp: START - 20_000,
    triggerCondition: 'Price below 49000',
    isTrigger: true,
    triggerPx: '49000.0',
    children: [],
    isPositionTpsl: true,
    reduceOnly: true,
    orderType: 'Stop Market',
    origSz: '0.0',
    tif: null,
    cloid: null,
    ...order,
  },
  status,
  statusTimestamp,
});
const market = {
  orderType: 'Market',
  isTrigger: false,
  triggerPx: '0.0',
  triggerCondition: 'N/A',
  isPositionTpsl: false,
  reduceOnly: false,
};
const opened = line('filled', START - 30_000, { ...market, oid: 1, side: 'B', origSz: '1.5', timestamp: START - 30_000 });
const stopPlaced = line('open', START - 20_000, {});
const stopTakenAway = line('canceled', START + MINUTE_MS + 30_000, {});

async function replayOf(told: { readonly past: readonly unknown[]; readonly open?: readonly unknown[] } | 'no answer') {
  const [selloff] = buildRecordedScenarios();
  const bars = [...(selloff?.leadCandles ?? []), ...(selloff?.revealedCandles ?? [])]
    .filter((c) => c.symbol === 'BTC-PERP')
    .flatMap((c) => c.candles)
    .map((c) => ({
      openMs: c.openMs,
      open: formatAmount(c.openPrice),
      high: formatAmount(c.highPrice),
      low: formatAmount(c.lowPrice),
      close: formatAmount(c.closePrice),
      volume: formatAmount(c.baseVolume),
    }));
  const reader = new AddressReader({
    allowance: { room: async () => undefined, held: () => undefined },
    fetch: async (_url, { body }) => {
      const { type } = JSON.parse(body);
      if (told === 'no answer') return { ok: false, status: 500, text: async () => '' };
      const answer = type === 'historicalOrders' ? told.past : type === 'frontendOpenOrders' ? (told.open ?? []) : null;
      return { ok: true, status: 200, text: async () => JSON.stringify(answer) };
    },
  });
  const record: RealRecord = {
    now: { worth: a('4400'), futures: a('-600') },
    points: [{ atMs: START - MINUTE_MS, worth: a('5000'), made: ZERO }],
    futures: [],
  };
  return buildScenarioFromAddress({
    rawAddress: PUBLIC,
    shown: true,
    id: 'orders-then',
    nowMs: NOW,
    listedCoins: BTC_ETH_COINS,
    reads: {
      account: async () => ({
        money: 'together',
        lists: [{ list: '', token: 0, worth: a('4400'), positions: [] }],
        coins: [{ token: 0, name: 'USDC', total: a('4400') }],
        orders: [],
        ordersCut: false,
        sliced: [],
        leverage: new Map(),
        atMs: NOW,
        steady: true,
      }),
      record: async () => record,
      role: async () => ({ is: 'account' }),
      volume: async () => new Map(),
      fills: async () => ({
        fromMs: null,
        lines: [
          fill({}),
          fill({ id: 'g', orderId: '2', side: 'sell', price: a('48840'), before: a('1.5'), made: a('-630'), atMs: START + 10 * MINUTE_MS }),
        ],
      }),
      funding: async () => [],
      moves: async () => ({ fromMs: null, lines: [] }),
      orders: (...asked) => reader.orders(...asked),
    },
    history: {
      candles: async () => bars,
      candlesSoFar: async ({ endMs }) => ({ rows: bars, wholeToMs: endMs }),
      wideBook: async () => {
        throw new Error('no book');
      },
      fundingHistory: async () => [],
    },
  });
}

// Catches: "Do nothing" on a real account played without the stop the person had, because the app said that the exchange doesn't show it.
it('“Do nothing” sells at the stop that really stood at that minute, to the cent, though it never filled', async () => {
  const built = await replayOf({ past: [stopTakenAway, stopPlaced, opened] });
  if (!built.ok) throw new Error(built.words);
  const shown = buildPublicScenario(built.scenario);
  expect(shown.startMs).toBe(START);
  expect(shown.orders).toMatchObject([
    { symbol: 'BTC-PERP', side: 'sell', kind: 'stop', triggerPrice: a('49000'), size: a('1.5'), reduceOnly: true },
  ]);
  expect(shown.ordersWhole).toBe(true);
  expect(shown.gaps.join(' ')).toContain('Both futures start with what stood in these markets at that minute: 1 stop.');
  expect(shown.gaps.join(' ')).not.toContain('aren’t in Hyperliquid’s public history');

  const { baseline: nothing } = await runTwinFutures(built.scenario, null, null);
  // 1.5 BTC from $49,199 to the stop at $49,000, and 0.045% of $73,500 as the fee.
  expect(nothing.change).toBe(a('-331.575'));
  expect(nothing.endPositions).toEqual([]);

  // The planted opposite, as it was until now: held to the end of the ten minutes, at $48,838.
  const without = await runTwinFutures({ ...built.scenario, initialOrders: [] }, null, null);
  expect(without.baseline.change).toBe(a('-541.5'));
});

// Catches: a list that ends too early taken for one that says that no stop stood.
it('says from when on the list of past orders goes back when that is after the minute, and still keeps a stop that stands today', async () => {
  const short = await replayOf({ past: [line('canceled', START + 5 * MINUTE_MS + 20_000, { oid: 90, timestamp: START + 5 * MINUTE_MS })] });
  if (!short.ok) throw new Error(short.words);
  expect(short.scenario.initialOrders).toEqual([]);
  expect(short.scenario.ordersWhole).toBe(false);
  expect(short.scenario.gaps.join(' ')).toContain(
    'Hyperliquid’s list of this account’s past orders goes back only to 24 Dec 2026, 18:21 UTC. Any that stood at that minute and ended before then are missing.',
  );

  const still = await replayOf({ past: [], open: [stopPlaced.order] });
  if (!still.ok) throw new Error(still.words);
  expect(still.scenario.initialOrders).toMatchObject([{ kind: 'stop', triggerPrice: a('49000'), size: a('1.5') }]);
  expect(still.scenario.ordersWhole).toBe(false);

  const none = await replayOf({ past: [opened] });
  if (!none.ok) throw new Error(none.words);
  expect(none.scenario.ordersWhole).toBe(true);
  expect(none.scenario.gaps.join(' ')).toContain('No stop, target or limit order stood in these markets at that minute.');

  // An answer that didn't come is no answer about stops.
  expect(await replayOf('no answer')).toMatchObject({ ok: false, failure: 'no_answer' });
});

// Catches: the wrong size, a stop that was gone or not there yet, an exit of an entry that hadn't filled played as a live stop.
it('takes each order that stood with the size it had then', () => {
  const T = 1_000_000;
  const past = (id: string, more: Partial<RealPastOrder>): RealPastOrder => ({
    id,
    coin: 'BTC',
    side: 'sell',
    kind: 'limit',
    limit: true,
    price: a('51000'),
    trigger: null,
    size: ZERO,
    sent: a('1'),
    wholePosition: false,
    closesOnly: false,
    placedAtMs: T - 100,
    behind: null,
    firedAtMs: null,
    endedAtMs: T + 100,
    ...more,
  });
  const stop = { kind: 'stop', limit: false, trigger: a('48000'), closesOnly: true } as const;
  const at = (lines: readonly RealPastOrder[], fills: readonly RealFill[] = [], standing: readonly RealPastOrder[] = []) => {
    const then = ordersStandingAt({
      standing,
      past: { fromMs: T - 500, lines },
      fills,
      tradesFromMs: T - 1000,
      positions: new Map([['BTC', a('2')]]),
      startMs: T,
    });
    return {
      ...then,
      orders: then.orders.map((o) => `${o.kind} ${o.side} ${formatAmount(o.size)}${o.parentId ? ' behind an entry' : ''}`),
    };
  };
  const trade = (orderId: string, more: Partial<RealFill>) =>
    fill({ id: orderId, orderId, side: 'sell', size: a('0.3'), before: a('2'), ...more });

  expect(at([past('1', { ...stop, wholePosition: true, sent: ZERO })]).orders).toEqual(['stop sell 2']);
  expect(at([past('1', { ...stop, sent: a('5') })]).orders).toEqual(['stop sell 2']);
  expect(at([past('1', stop)], [], [past('1', { ...stop, endedAtMs: null })]).orders).toEqual(['stop sell 1']);
  // Gone before, there only after, on the wrong side.
  expect(
    at([past('1', { ...stop, endedAtMs: T - 1 }), past('2', { ...stop, placedAtMs: T }), past('3', { ...stop, side: 'buy' })]).orders,
  ).toEqual([]);
  // What traded since was still waiting then. What traded before wasn't.
  expect(at([past('1', { size: a('0.2') })], [trade('1', { size: a('0.5'), atMs: T - 50 }), trade('1', { atMs: T + 50 })]).orders).toEqual([
    'limit sell 0.5',
  ]);
  // Cut without a trade when the position got smaller after that minute.
  expect(at([past('1', { closesOnly: true, size: a('0.4') })], [trade('x', { size: a('1.6'), atMs: T + 50 })]).orders).toEqual([
    'limit sell 1',
  ]);
  // Or perhaps before it: nobody tells, so it is left out and said.
  expect(at([past('1', { closesOnly: true, size: a('0.4') })], [trade('x', { size: a('1.6'), atMs: T - 50 })])).toMatchObject({
    orders: [],
    leftOut: 1,
  });
  // A stop with a limit, set off before that minute, waits in the book. One set off after it is still a stop.
  expect(at([past('1', { ...stop, limit: true, closesOnly: false, size: a('1'), firedAtMs: T - 10 })]).orders).toEqual(['limit sell 1']);
  expect(at([past('1', { ...stop, limit: true, firedAtMs: T + 10 })]).orders).toEqual(['stop sell 1']);
  // The stop of an entry that filled only later waits behind it. One of an entry that had filled is live.
  const entry = past('1', { side: 'buy', price: a('47000') });
  const exit = past('2', { ...stop, behind: '1' });
  expect(at([entry, exit], [trade('1', { side: 'buy', size: a('1'), atMs: T + 90 })]).orders).toEqual([
    'limit buy 1',
    'stop sell 1 behind an entry',
  ]);
  expect(at([{ ...entry, endedAtMs: T - 1 }, exit]).orders).toEqual(['stop sell 1']);
  // The same when the exit still stands today, where the exchange no longer names its entry.
  const standsYet = past('2', { ...stop, endedAtMs: null });
  expect(at([entry, exit], [trade('1', { side: 'buy', size: a('1'), atMs: T + 90 })], [standsYet]).orders).toEqual([
    'limit buy 1',
    'stop sell 1 behind an entry',
  ]);
  expect(at([{ ...entry, endedAtMs: T - 1 }, exit], [], [standsYet]).orders).toEqual(['stop sell 1']);
  // An entry that had nothing left takes its exit out with it, and that is said.
  expect(at([entry, exit])).toMatchObject({ orders: [], leftOut: 1 });
  // A trailing stop's price of that minute isn't told. An entry isn't filled without the exit that hung on it.
  expect(at([past('1', { ...stop, kind: 'unknown' })])).toMatchObject({ orders: [], leftOut: 1 });
  expect(at([entry, { ...exit, kind: 'unknown' }], [trade('1', { side: 'buy', size: a('1'), atMs: T + 90 })])).toMatchObject({
    orders: [],
    leftOut: 2,
  });
  expect(at([past('1', { coin: 'ETH' })])).toMatchObject({ orders: [], leftOut: 0, elsewhere: true });
});
