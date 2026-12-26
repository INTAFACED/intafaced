import { describe, expect, it } from 'vitest';
import type { RealCoins, RealFill } from '@intafaced/address-reader';
import { parseAmount as a, ZERO } from '@intafaced/ledger-client/money';
import { beforeOf, closedOf } from './before.js';

const AT = Date.parse('2026-12-20T09:41:07.123Z');
const HOUR = 3_600_000;
let n = 0;
const fill = (side: 'buy' | 'sell', size: string, before: string, more: Partial<RealFill> = {}): RealFill => ({
  id: String(++n),
  orderId: String(n),
  coin: 'BTC',
  side,
  price: a('50000'),
  size: a(size),
  before: a(before),
  made: null,
  taker: true,
  fee: a('0.1'),
  feeCoin: 'USDC',
  liquidates: false,
  atMs: AT + n * HOUR,
  ...more,
});
const NO_COINS: RealCoins = { prices: new Map(), pairs: new Map(), named: new Map() };

describe('what a closed trade made', () => {
  it('is what its fills made less every fee of them, to the last digit', () => {
    const trade = [
      fill('buy', '1', '0', { fee: a('0.100001') }),
      fill('buy', '1', '1', { fee: a('0.200002') }),
      fill('sell', '0.5', '2', { made: a('-3.000004'), fee: a('0.000001') }),
      fill('sell', '1.5', '1.5', { made: a('10'), fee: a('-0.05') }),
    ];
    expect(closedOf(trade)).toEqual([{ symbol: 'BTC-PERP', side: 'long', result: a('6.749992'), filledAt: new Date(trade[3]!.atMs) }]);
  });

  // Catches: a long that turned into a short in one fill told as one trade, or its fee counted twice or lost.
  it('splits a fill that turns it around, and no part of its fee is lost', () => {
    const both = closedOf([
      fill('buy', '1', '0', { fee: ZERO }),
      fill('sell', '3', '1', { made: a('30'), fee: a('0.1') }),
      fill('buy', '2', '-2', { made: a('-6'), fee: ZERO }),
    ]);
    expect(both.map(({ side }) => side)).toEqual(['long', 'short']);
    expect(both[0]!.result + both[1]!.result).toBe(a('23.9'));
    expect(both[0]!.result).toBe(a('30') - a('0.1') / 3n);
  });

  // Catches: a result that leaves out what happened before the list begins, or in a fill that never came.
  it.each([
    ['it began before the list', [fill('sell', '1', '1', { made: a('5') })]],
    ['a fill in the middle is missing', [fill('buy', '1', '0'), fill('sell', '2', '2', { made: a('5') })]],
    ['its fee was no dollar', [fill('buy', '1', '0', { feeCoin: 'HYPE' }), fill('sell', '1', '1', { made: a('5') })]],
    ['the exchange doesn’t say what it made', [fill('buy', '1', '0'), fill('sell', '1', '1')]],
    ['it is still open', [fill('buy', '2', '0'), fill('sell', '1', '2', { made: a('5') })]],
  ])('is not told when %s', (_, fills) => {
    expect(closedOf(fills)).toEqual([]);
  });
});

describe('what leaves about an account', () => {
  const fills = [
    fill('buy', '1.2345', '0', { price: a('48123.5') }),
    fill('sell', '1.2345', '1.2345', { made: a('17.5'), price: a('48140.1') }),
  ];
  const told = (lent: boolean) => beforeOf({ lines: fills, fromMs: AT }, { coins: NO_COINS, lent, untilMs: AT + 1_000 * HOUR });

  // Catches: one exact fill, or the second of it, of the account that we lend. The public list of trades names both sides of each.
  it('is of a lent one no fill, no size, no price and no time of day', () => {
    const one = told(true);
    expect(one.closed).toEqual([{ symbol: 'BTC-PERP', side: 'long', result: a('17.3'), filledAt: expect.any(Date) }]);
    expect(one.fills).toEqual([]);
    for (const at of [one.tradesFrom!, one.closed[0]!.filledAt]) expect(at.toISOString()).toMatch(/T00:00:00\.000Z$/);
    // the day behind the first one, so that nothing of a half day is called whole
    expect(one.tradesFrom!.getTime()).toBeGreaterThanOrEqual(AT);
    const wire = JSON.stringify(one, (_, value: unknown) => (typeof value === 'bigint' ? String(value) : value));
    for (const { size, price, id, atMs } of fills)
      for (const secret of [String(size), String(price), `"${id}`, new Date(atMs).toISOString()]) expect(wire).not.toContain(secret);
  });

  it('is of a pasted one everything, the newest first, up to the moment it was read', () => {
    const one = told(false);
    expect(one).toMatchObject({ lent: false, tradesFrom: new Date(AT), closed: [{ filledAt: new Date(fills[1]!.atMs) }] });
    expect(one.fills.map(({ side, size, price, fee, realisedPnl }) => [side, size, price, fee, realisedPnl])).toEqual([
      ['sell', a('1.2345'), a('48140.1'), a('0.1'), a('17.5')],
      ['buy', a('1.2345'), a('48123.5'), a('0.1'), null],
    ]);
    const early = beforeOf({ lines: fills, fromMs: null }, { coins: NO_COINS, lent: false, untilMs: fills[0]!.atMs });
    expect([early.fills.length, early.closed.length, early.tradesFrom]).toEqual([1, 0, null]);
  });

  // Catches: "nothing is missing since" a day whose trades were cut off the end of a long list.
  it('says that nothing is missing only from behind the last one it left out', () => {
    const many = Array.from({ length: 103 }, (_, i) => [
      fill('buy', '1', '0', { atMs: AT + i * 24 * HOUR }),
      fill('sell', '1', '1', { made: a('5'), atMs: AT + i * 24 * HOUR + HOUR }),
    ]).flat();
    const of = (lent: boolean) => beforeOf({ lines: many, fromMs: AT }, { coins: NO_COINS, lent, untilMs: AT + 1_000 * 24 * HOUR });
    const last = AT + 2 * 24 * HOUR + HOUR;
    expect([of(false).closed.length, of(false).tradesFrom]).toEqual([100, new Date(last + 1)]);
    expect(of(true).tradesFrom!.getTime()).toBeGreaterThan(last);
    expect(of(true).tradesFrom!.toISOString()).toMatch(/T00:00:00\.000Z$/);
  });
});
