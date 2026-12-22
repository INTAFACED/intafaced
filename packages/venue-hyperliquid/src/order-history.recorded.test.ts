import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client/money';
import type { FetchLike } from './core.js';
import { parseRecording } from './recorded.js';
import { HyperliquidTestnetUserVenue } from './venue.js';
import { HyperliquidWalletReads } from './wallet-reads.js';

const TRADER = '0x00000000000000000000000000000000000000ab';
const run = parseRecording(
  JSON.parse(fs.readFileSync(new URL('../recordings/frozen-2026-12-04-J-derivatives-03.json', import.meta.url), 'utf8')),
).calls;

const byBody: FetchLike = async (_input, init) => {
  const body = JSON.stringify(JSON.parse(String(init?.body)));
  const call = run.findLast((c) => JSON.stringify(c.request).replaceAll('<trader>', TRADER) === body);
  if (!call) throw new Error(`no recorded answer for ${body}`);
  const text = JSON.stringify(call.answer).replaceAll('<trader>', TRADER);
  return { ok: true, status: 200, text: async () => text };
};

const account = { venueId: 'hyperliquid-testnet', owner: TRADER, subAccount: null };
const historyAnswer = run.find((c) => (c.request as { type?: string }).type === 'historicalOrders')!.answer as {
  status: string;
  order: { oid: number };
}[];

describe('order history from the venue', () => {
  for (const [name, reader] of [
    ['the browser reader', () => new HyperliquidWalletReads({ fetch: byBody, warn: () => {} })],
    ['the venue server', () => new HyperliquidTestnetUserVenue({ appEnv: 'test', fetch: byBody })],
  ] as const) {
    it(`${name} shows each order once, with its final state`, async () => {
      const rows = (await reader().orderHistory(account)).value;
      expect(rows).toHaveLength(16);
      const ids = rows.map((r) => r.order.venueOrderId);
      expect(new Set(ids).size).toBe(16);
      const count = (s: string) => rows.filter((r) => r.order.status === s).length;
      expect({ open: count('open'), filled: count('filled'), canceled: count('canceled') }).toEqual({ open: 0, filled: 6, canceled: 10 });
      for (const r of rows) {
        const final = historyAnswer.find((e) => String(e.order.oid) === r.order.venueOrderId && e.status !== 'open')!;
        expect(r.order.status, r.order.venueOrderId ?? '').toBe(final.status === 'canceled' ? 'canceled' : 'filled');
      }
      const placed = rows.map((r) => r.placedAt.getTime());
      expect(placed).toEqual([...placed].sort((a, b) => b - a));
    });
  }
});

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
