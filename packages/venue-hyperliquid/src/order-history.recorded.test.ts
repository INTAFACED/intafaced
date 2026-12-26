import { expect, it } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client/money';
import type { FetchLike } from './core.js';
import { HyperliquidWalletReads } from './wallet-reads.js';

const TRADER = '0x00000000000000000000000000000000000000ab';

const account = { venueId: 'hyperliquid-testnet', owner: TRADER, subAccount: null };

/**
 * External: Two stops that fired, as Hyperliquid's main network answered `historicalOrders` and `orderStatus` on 22 Dec 2026: one filled,
 * one stop limit that has sold nothing. The second isn't reduce-only: the trader opens a position with it, so its origin is the trader. The traders' addresses are left out and the client order ids are ours.
 */
const stop = { side: 'A', children: [], isPositionTpsl: false };
const filledCloid = `0x${'a1'.repeat(16)}`;
const unfilledCloid = `0x${'b2'.repeat(16)}`;
const filled = { ...stop, coin: 'VVV', oid: 639712800517, reduceOnly: true, orderType: 'Stop Market', origSz: '0.67', cloid: filledCloid };
const filledArmed = {
  ...filled,
  limitPx: '27.062',
  sz: '0.67',
  timestamp: 1797823005844,
  triggerCondition: 'Price below 30.069',
  isTrigger: true,
  triggerPx: '30.069',
  tif: null,
};
const filledLast = {
  order: {
    ...filled,
    limitPx: '27.063',
    sz: '0.0',
    timestamp: 1797842199526,
    triggerCondition: 'Triggered',
    isTrigger: false,
    triggerPx: '0.0',
    tif: 'Gtc',
  },
  status: 'filled',
  statusTimestamp: 1797842199526,
};
const unfilled = {
  ...stop,
  coin: 'SOL',
  oid: 614957788995,
  reduceOnly: false,
  orderType: 'Stop Limit',
  limitPx: '67.55',
  sz: '10362.69',
  origSz: '10362.69',
  timestamp: 1795511092604,
  triggerCondition: 'Price below 53.017',
  isTrigger: true,
  triggerPx: '53.017',
  tif: null,
  cloid: unfilledCloid,
};
const unfilledLast = { order: unfilled, status: 'triggered', statusTimestamp: 1796425760154 };
const firedHistory = [
  filledLast,
  { order: filledArmed, status: 'triggered', statusTimestamp: 1797842199526 },
  { order: filledArmed, status: 'open', statusTimestamp: 1797823005844 },
  unfilledLast,
  { order: unfilled, status: 'open', statusTimestamp: 1795511092604 },
];

const firedStops =
  (history: 'answers' | 'fails', rows: readonly unknown[] = firedHistory): FetchLike =>
  async (_input, init) => {
    const { type, oid } = JSON.parse(init.body) as { type: string; oid?: string };
    const answers: Record<string, unknown> = {
      meta: { universe: [] },
      spotMeta: { universe: [], tokens: [] },
      activeAssetData: { leverage: { type: 'cross', value: 10 } },
      orderStatus: { status: 'order', order: oid === filledCloid ? filledLast : unfilledLast },
      ...(history === 'answers' ? { historicalOrders: rows } : {}),
    };
    const known = type in answers;
    return { ok: known, status: known ? 200 : 500, text: async () => JSON.stringify(answers[type] ?? null) };
  };
const readerOf = (history: 'answers' | 'fails') => new HyperliquidWalletReads({ fetch: firedStops(history), warn: () => {} });

// Catches: a stop that fired reads as one still waiting, or as an order that never had a trigger (#16546); the simulator always gives the time, and the venue drops the trigger only from its real answers.
it('a stop that fired says so, with its trigger, the time it fired and what it sold, by its id and in the history', async () => {
  const reader = readerOf('answers');
  const history = (await reader.orderHistory(account)).value;
  for (const [cloid, expected] of [
    [
      filledCloid,
      {
        status: 'filled',
        origin: 'stop',
        filled: parseAmount('0.67'),
        remaining: 0n,
        trigger: { price: parseAmount('30.069'), state: 'triggered', triggeredAt: new Date(1797842199526) },
      },
    ],
    [
      unfilledCloid,
      {
        status: 'open',
        origin: 'user',
        filled: 0n,
        remaining: parseAmount('10362.69'),
        trigger: { price: parseAmount('53.017'), state: 'triggered', triggeredAt: new Date(1796425760154) },
      },
    ],
  ] as const) {
    expect((await reader.orderByClientId(account, cloid)).value).toMatchObject(expected);
    expect(history.find((r) => r.order.venueClientOrderId === cloid)!.order).toMatchObject(expected);
  }
  // The history only adds the trigger: an order whose history can't be read is still read, since placing and cancelling wait on it.
  expect((await readerOf('fails').orderByClientId(account, filledCloid)).value).toMatchObject({ status: 'filled', origin: 'stop' });
});

/**
 * External: A limit entry signed with its stop, in the shape Hyperliquid's public testnet answers `historicalOrders` (22 Dec 2026): both placed at the
 * same time, and the stop named only in the entry's `children`. In the entry's first row the child carries the entry's own `oid`.
 */
const entryCloid = `0x${'c3'.repeat(16)}`;
const besideCloid = `0x${'d4'.repeat(16)}`;
const signedAt = 1797811200000;
const resting = {
  coin: 'BTC',
  side: 'B',
  limitPx: '90000.0',
  oid: 100,
  triggerCondition: 'N/A',
  isTrigger: false,
  triggerPx: '0.0',
  isPositionTpsl: false,
  reduceOnly: false,
  orderType: 'Limit',
  origSz: '0.01',
  tif: 'Gtc',
  cloid: entryCloid,
  timestamp: signedAt,
};
const beside = {
  ...filledArmed,
  coin: 'BTC',
  oid: 101,
  limitPx: '79200.0',
  sz: '0.01',
  origSz: '0.01',
  cloid: besideCloid,
  timestamp: signedAt,
};
const signedTogether = [
  { order: { ...resting, sz: '0.0', children: [beside] }, status: 'filled', statusTimestamp: signedAt + 71_368 },
  { order: beside, status: 'open', statusTimestamp: signedAt },
  { order: { ...resting, sz: '0.01', children: [{ ...beside, oid: 100 }] }, status: 'open', statusTimestamp: signedAt },
];

// Catches: a trade said to have opened with no stop although its stop was signed with it: placed before the fill, that stop is tied to the entry by nothing but this list.
it('an exit signed with its entry names that entry, and nothing names itself', async () => {
  const reader = new HyperliquidWalletReads({ fetch: firedStops('answers', signedTogether), warn: () => {} });
  const rows = (await reader.orderHistory(account)).value.map(({ order }) => [order.venueClientOrderId, order.parentClientOrderId ?? null]);
  expect(new Map(rows as [string, string | null][])).toEqual(
    new Map([
      [entryCloid, null],
      [besideCloid, entryCloid],
    ]),
  );
});

/**
 * External: What Hyperliquid's test network answered for a TEST wallet on 25 Dec 2026. A stop for 0.02 went off when 0.01 was left, and it
 * is listed as 0.02 filled; its one trade is for 0.01. A closing order that waits was cut from 0.0127 to 0.0089 without a trade, and is
 * listed with both sizes, as one that filled in part. The client order ids and the number and time of the second order are ours.
 */
const late = { coin: 'ETH', side: 'A', children: [], isPositionTpsl: false, reduceOnly: true, orderType: 'Stop Market', origSz: '0.02' };
const lateCloid = `0x${'c3'.repeat(16)}`;
const lateLast = {
  order: {
    ...late,
    limitPx: '1453.7',
    sz: '0.0',
    oid: 67748797477,
    timestamp: 1798132722992,
    triggerCondition: 'Triggered',
    isTrigger: false,
    triggerPx: '0.0',
    tif: 'Gtc',
    cloid: lateCloid,
  },
  status: 'filled',
  statusTimestamp: 1798132722992,
};
const cut = {
  ...late,
  limitPx: '1902.3',
  sz: '0.0089',
  origSz: '0.0127',
  oid: 67748700001,
  timestamp: 1798131198000,
  triggerCondition: 'N/A',
  isTrigger: false,
  triggerPx: '0.0',
  orderType: 'Limit',
  tif: 'Gtc',
  cloid: `0x${'d4'.repeat(16)}`,
};
const trade = {
  coin: 'ETH',
  side: 'A',
  dir: 'Close Long',
  crossed: true,
  feeToken: 'USDC',
  hash: `0x${'0'.repeat(64)}`,
  twapId: null,
};
const trades = [
  {
    ...trade,
    px: '1583.3',
    sz: '0.01',
    time: 1798132719310,
    startPosition: '0.02',
    closedPnl: '-0.005',
    oid: 67748796864,
    fee: '0.007124',
    tid: 1,
  },
  {
    ...trade,
    px: '1583.0',
    sz: '0.01',
    time: 1798132722992,
    startPosition: '0.01',
    closedPnl: '-0.008',
    oid: 67748797477,
    fee: '0.007123',
    tid: 2,
  },
];

// Catches: a stop or a close shown with the size it was sent with, when the exchange traded only what was left of the position, and a
// closing order that waits shown as partly filled when nothing of it traded (Hyperliquid's test network, 25 Dec 2026).
it('an order that only closes says what it traded, not what it was sent for', async () => {
  let listed: readonly unknown[] = trades.slice(0, 1);
  const asked: string[] = [];
  const reader = new HyperliquidWalletReads({
    warn: () => {},
    clock: () => new Date(1798132730000),
    fetch: async (_input, init) => {
      const { type } = JSON.parse(init.body) as { type: string };
      asked.push(type);
      const answers: Record<string, unknown> = {
        meta: { universe: [] },
        spotMeta: { universe: [], tokens: [] },
        historicalOrders: [lateLast],
        orderStatus: { status: 'order', order: lateLast },
        frontendOpenOrders: [cut],
        userFillsByTime: listed,
      };
      return { ok: true, status: 200, text: async () => JSON.stringify(answers[type] ?? null) };
    },
  });
  const stopNow = async () => (await reader.orderHistory(account, { fresh: true })).value[0]!.order;
  const sizes = { amount: parseAmount('0.01'), filled: parseAmount('0.01'), remaining: 0n, averagePrice: parseAmount('1583') };
  expect(await stopNow(), 'its trade is not listed yet, so it stays as the exchange lists it').toMatchObject({
    filled: parseAmount('0.02'),
    fillUnverified: true,
    averagePrice: null,
  });
  listed = trades;
  // Catches: "You asked for 0.01" about an order that was sent for 0.02. The exchange goes on listing the size it was sent with.
  const sent = { sentAmount: parseAmount('0.02') };
  expect(await stopNow()).toMatchObject({ ...sizes, ...sent, status: 'filled', origin: 'stop' });
  const reads = () => asked.filter((type) => type === 'userFillsByTime').length;
  const once = reads();
  expect((await reader.orderByClientId(account, lateCloid)).value).toMatchObject(sizes);
  expect(await stopNow()).toMatchObject(sizes);
  expect(reads(), 'what an order that ended has traded is read once').toBe(once);
  expect((await reader.openOrders(account)).value).toMatchObject([
    { status: 'open', amount: parseAmount('0.0089'), sentAmount: parseAmount(cut.origSz), filled: 0n, remaining: parseAmount('0.0089') },
  ]);
});

// Catches: a cut looks exactly like a partial fill in the order alone. A failed fill read must leave the open size usable without certifying a trade.
it('keeps a reduction unverified until it can read the trades, then uses only what traded', async () => {
  let available = false;
  const reader = new HyperliquidWalletReads({
    warn: () => {},
    clock: () => new Date(1798132730000),
    fetch: async (_input, init) => {
      const { type } = JSON.parse(init.body) as { type: string };
      const answers: Record<string, unknown> = {
        meta: { universe: [] },
        spotMeta: { universe: [], tokens: [] },
        frontendOpenOrders: [cut],
        userFillsByTime: available ? [{ ...trades[0], oid: cut.oid, sz: '0.001' }] : null,
      };
      return { ok: true, status: 200, text: async () => JSON.stringify(answers[type] ?? null) };
    },
  });
  const open = async () => (await reader.openOrders(account)).value[0]!;
  const remaining = parseAmount(cut.sz);
  expect(await open()).toMatchObject({ fillUnverified: true, remaining });
  available = true;
  const actual = await open();
  expect(actual).toMatchObject({ filled: parseAmount('0.001'), amount: parseAmount('0.0099'), remaining });
  expect(actual).not.toHaveProperty('fillUnverified');
});
