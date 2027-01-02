import { expect, it } from 'vitest';
import type { Order } from '../plug.ts';
import { dearestFirst, drawnOf, farTold, highestFirst, namesOf, nearestOf, opened, orderType, pricedOf } from './distance.ts';

it('tells orders close by apart, which all read 0.0% before', () => {
  expect(['49152', '49151', '49149'].map((at) => farTold('49170', at, '1'))).toEqual(['$18', '$19', '$21']);
  expect(farTold('0.82741', '0.82700', '0.00001')).toBe('$0.00041');
  expect(farTold('49170', '49170', '1')).toBe('$0');
  expect(farTold('49170.4', '49170', '1')).toBe('<$1');
});
it('says a share from a tenth of a percent on', () => {
  expect(farTold('49170', '49120.83', '1')).toBe('0.1%');
  expect(farTold('100', '104.25', '0.01')).toBe('4.3%');
  expect(farTold('100', '99.91', '0.01')).toBe('$0.09');
  expect(farTold('100', '250', '0.01')).toBe('>99%');
  expect(farTold('0', '250', '0.01')).toBeNull();
});
it('keeps labels in the order of their prices when they share a pixel', () => {
  const as = (v: number): { v: number; at: number } => ({ v, at: 244 });
  expect(highestFirst([as(49149), as(49152), as(49151), as(49170)]).map((x) => x.v)).toEqual([49170, 49152, 49151, 49149]);
});
it('lists waiting orders from the highest price to the lowest, and one without a price last', () => {
  const at = (price: string | null, trigger: string | null = null): { price: string | null; trigger: string | null } => ({
    price,
    trigger,
  });
  expect(
    dearestFirst([at('49512'), at('49515'), at('49518'), at(null), at('49379'), at(null, '49382'), at('9999')]).map(
      (o) => o.price ?? o.trigger,
    ),
  ).toEqual(['49518', '49515', '49512', '49382', '49379', '9999', null]);
});
it('gives orders of one side that lie close together one name, and every other line its own', () => {
  const line = (kind: string, at: number, word = `${kind} 1`): { kind: string; at: number; word: string } => ({ kind, at, word });
  const said = (all: ReturnType<typeof line>[]): [number, string][] => [...namesOf(all, 19)];
  expect(said([line('sell', 50), line('sell', 52), line('sell', 54), line('last', 60, ''), line('sell', 150)])).toEqual([
    [1, '3 sells'],
    [4, 'sell 1'],
  ]);
  expect(said([line('sell', 50), line('last', 52, ''), line('buy', 54), line('buy', 73)])).toEqual([
    [0, 'sell 1'],
    [2, 'buy 1'],
    [3, 'buy 1'],
  ]);
  expect(said([line('stop', 50), line('entry', 52), line('target', 54)])).toHaveLength(3);
  const four = [line('sell', 50), line('sell', 52), line('sell', 54), line('sell', 56)];
  expect([...namesOf(four, 19, 4)]).toEqual([[1, '4 sells']]);
  expect([...namesOf(four.slice(1), 19, 4)].map(([, word]) => word)).toEqual(['sell 1', 'sell 1', 'sell 1']);
});

// Catches: with 160 orders in one coin the axis beside the chart said 55,200 where the price stands at 66,000, and the price of now not at all.
it('lets a price of a stack stand only at the height of its own line, and never drops what has to be read', () => {
  const line = (v: number, kind = 'buy', firm = false) => ({ v, at: 500 - v, kind, firm });
  const said = (all: ReturnType<typeof line>[], now: number): number[] =>
    [...pricedOf(all, 21, now)].map((i) => all[i]!.v).sort((a, b) => b - a);
  const sells = Array.from({ length: 80 }, (_, i) => line(480 - i * 2, 'sell')),
    buys = Array.from({ length: 80 }, (_, i) => line(210 - i * 2)),
    all = [...sells, line(300, 'last', true), ...buys.slice(0, 40), line(131, 'stop', true), ...buys.slice(40)];
  const kept = said(all, 300);
  expect(kept).toContain(300);
  expect(kept).toContain(131);
  // The order next to be reached is among them, on both sides.
  expect(kept).toContain(322);
  expect(kept).toContain(210);
  for (const [i, v] of kept.entries()) if (i) expect(kept[i - 1]! - v).toBeGreaterThanOrEqual(21);
  // A few close together make room for each other, as before.
  expect(said(sells.slice(0, 8), 300)).toHaveLength(8);
  // In a stack an alert gives way to an order that waits further away.
  const mixed = [...sells.slice(0, 9), line(462, 'alert')];
  expect(said(mixed, 300)).toEqual([464]);
});

// Catches: each of 500 orders opened the chart for the next one, from 29,000 to 70,000 for a week between 44,000 and 50,000, and the candles lay flat.
it('opens a chart for lines close by, however many wait behind them', () => {
  const row = Array.from({ length: 500 }, (_, i) => 101 + i);
  expect(opened(90, 100, [])).toEqual({ lo: 90, hi: 100 });
  expect(opened(90, 100, [103, 85])).toEqual({ lo: 85, hi: 103 });
  expect(opened(90, 100, row)).toEqual({ lo: 90, hi: 105 });
  expect(opened(90, 100, [...row].reverse())).toEqual({ lo: 90, hi: 105 });
});
it('draws the lines of a stack apart from each other, and from every line with a price', () => {
  const lines = Array.from({ length: 40 }, (_, at) => ({ at }));
  expect([...drawnOf(lines, new Set([10]), 7)]).toEqual([0, 7, 17, 24, 31, 38]);
});

// Catches: with 500 orders on each side the list began 45% away, and the next one to fill stood five hundred lines below.
it('keeps the orders the price reaches next, in the order of the ladder, and what waits for no price', () => {
  const at = (p: number): { at: string } => ({ at: String(p) }),
    ladder = [...Array.from({ length: 500 }, (_, i) => at(600 - i)), ...Array.from({ length: 500 }, (_, i) => at(99 - i)), { at: null }];
  expect(nearestOf(ladder, '100', 5).map((x) => x.at)).toEqual(['102', '101', '99', '98', null]);
});

// Catches: a list printed the code's word "target" for a take profit, or called an order that opens a trade a stop loss, which would look like protection.
it('an order has one name in every list, and only what protects is called a stop loss', () => {
  const said = (o: Partial<Order>): string => orderType({ kind: 'stop', closesOnly: false, ...o });
  expect(said({ kind: 'target', role: 'target', closesOnly: true })).toBe('Take profit');
  expect(said({ role: 'stop', closesOnly: true })).toBe('Stop loss');
  expect(said({ closesOnly: true })).toBe('Stop loss');
  expect(said({ role: 'entry' })).toBe('Stop entry');
  expect(said({})).toBe('Stop entry');
  expect(said({ kind: 'limit' })).toBe('Limit');
});
