import { describe, expect, it } from 'vitest';
import type { Fill } from '../plug.ts';
import type { Before, ClosedTrade } from '../plug/copy.ts';
import { add, neg, sub } from './dec.ts';
import { endedOf, fillLines, lastTradeOf, leftWords } from './last-trade.ts';

const T = Date.parse('2026-12-20T10:00:00.000Z');
const trade = (over: Partial<ClosedTrade> = {}): ClosedTrade => ({
  openedAt: T,
  size: '0.5',
  entry: '3000',
  exit: '3010',
  made: '5',
  fees: '1.2345',
  fills: 2,
  funding: '-0.1111',
  ...over,
});
const past = (trades: readonly (ClosedTrade & { market?: string; at?: number })[], fills: Before['fills'] = []): Before => ({
  from: null,
  closed: trades.map(({ market = 'ETH-PERP', at = T + 3_600_000, ...one }, i) => ({
    id: `t${i}`,
    market,
    side: 'long',
    result: sub(one.made, one.fees),
    at,
    trade: one,
  })),
  fills,
});
const fill = (over: Partial<Fill>): Fill =>
  ({ id: 'f', market: 'ETH-PERP', side: 'buy', size: '0.25', price: '3000', at: T, ...over }) as Fill;
const every = () => true;

describe('the last finished trade of a looked-at account', () => {
  // Catches: cents that don't come to the sum under them, and a sum that is a cent beside what the trade really left.
  it('has parts that come to what was left, whatever the amounts are', () => {
    let seed = 7;
    const some = (most: number) => (seed = (seed * 48_271) % 2_147_483_647) % most;
    for (let i = 0; i < 400; i += 1) {
      const made = `${some(2) ? '-' : ''}${some(100_000)}.${String(some(1_000_000)).padStart(6, '0')}`,
        fees = `${some(500)}.${String(some(1_000_000)).padStart(6, '0')}`,
        funding = `${some(2) ? '-' : ''}${some(300)}.${String(some(1_000_000)).padStart(6, '0')}`;
      const one = lastTradeOf(past([trade({ made, fees, funding })]), every)!;
      expect(add(one.made, one.fees, one.funding!)).toBe(one.left);
      const off = sub(one.left, add(made, neg(fees), funding));
      expect(Math.abs(Number(off))).toBeLessThanOrEqual(0.005);
      expect([one.left, one.made, one.fees, one.funding!].every((x) => /^-?\d+(\.\d{1,2})?$/.test(x))).toBe(true);
    }
  });

  // Catches: funding nobody could read, shown as if there had been none.
  it('says when the funding isn’t known, and never shows it as nothing', () => {
    const one = lastTradeOf(past([trade({ funding: null })]), every)!;
    expect(one.funding).toBeNull();
    expect(leftWords(one)).toBe('after fees, before funding');
    expect(add(one.made, one.fees)).toBe(one.left);
    expect(leftWords(lastTradeOf(past([trade()]), every)!)).toBe('after fees and funding');
  });

  // Catches: another trade's fills on the chart, or the trade of a market this app can't open.
  it('is the newest one that can be opened, with its own fills only, the first one first', () => {
    const all = past(
      [trade({}), trade({ openedAt: T - 9_000_000 })].map((one, i) => ({ ...one, market: i ? 'ETH-PERP' : 'GONE-PERP' })),
      [
        fill({ id: 'after', at: T + 3_600_001 }),
        fill({ id: 'out', side: 'sell', at: T + 3_600_000 }),
        fill({ id: 'other', market: 'BTC-PERP', at: T + 5 }),
        fill({ id: 'in', at: T }),
        fill({ id: 'before', at: T - 9_000_001 }),
      ],
    );
    const one = lastTradeOf(all, (id) => id === 'ETH-PERP')!;
    expect([one.id, one.newest]).toEqual(['t1', true]);
    expect(one.fills.map((f) => f.id)).toEqual(['in', 'out']);
    expect(lastTradeOf(all, every, 'BTC-PERP')).toBeNull();
    expect(lastTradeOf(past([trade(), trade()]), every, 'ETH-PERP', 't1')).toMatchObject({ id: 't1', newest: false });
    expect(lastTradeOf(null, every)).toBeNull();
  });

  // Catches: "Sold 4.76" above a list that says "Sell 5.02", where one order closed the trade before and opened this one.
  it('counts of an order that turned the trade only the part in this trade', () => {
    const turned = { ...trade({ size: '4.76', fills: 3 }), at: T + 60_000 };
    const fills = [
      fill({ id: 'c', side: 'buy', size: '13.28', at: T + 60_000 }),
      fill({ id: 'b', side: 'buy', size: '0.76', at: T + 30_000 }),
      fill({ id: 'a', side: 'sell', size: '5.02' }),
    ];
    const as = (list: Fill[]) => {
      const all = past([turned], list);
      return lastTradeOf({ ...all, closed: all.closed.map((x) => ({ ...x, side: 'short' as const })) }, every)!.fills.map((f) => f.size);
    };
    expect(as(fills)).toEqual(['4.76', '0.76', '4']);
    // Where one of them is missing nobody knows which part it was.
    expect(as(fills.slice(1))).toEqual(['5.02', '0.76']);
  });

  // Catches: an older finished trade shown as the last one, or a net made of a part of the last one, where its first fills aren't there yet.
  it('has no result while its beginning is missing, and says that this trade is the last one', () => {
    const none = { future: (id: string) => id.endsWith('-PERP'), open: () => false };
    const fills = [
      fill({ id: 'out2', side: 'sell', at: T + 9_000_000, profit: '3' }),
      fill({ id: 'out1', side: 'sell', at: T + 8_000_000, profit: '2' }),
      fill({ id: 'coin', market: 'ETH-USDC', at: T + 9_500_000 }),
      fill({ id: 'old', side: 'sell', at: T + 3_600_000 }),
    ].toSorted((a, b) => b.at - a.at);
    const before = { ...past([trade()], fills), older: true as const };
    const ended = endedOf(before, none)!;
    expect(ended).toMatchObject({ market: 'ETH-PERP', at: T + 9_000_000, reading: true });
    expect(ended.fills.map((f) => f.id)).toEqual(['out1', 'out2']);
    expect(ended).not.toHaveProperty('left');
    expect(endedOf(before, { ...none, market: 'ETH-PERP' })).toEqual(ended);
    expect(endedOf({ ...before, older: undefined }, none)).toMatchObject({ reading: false });
    // Something is open there: its newest fill may belong to that.
    expect(endedOf(before, { ...none, open: (id) => id === 'ETH-PERP' })).toBeNull();
    // The finished trade is the one that ended last.
    expect(endedOf(past([trade()], [fill({ id: 'old', side: 'sell', at: T + 3_600_000 })]), none)).toBeNull();
    // Another market's trade ended later, and that one is whole.
    const later = past([{ ...trade(), market: 'BTC-PERP', at: T + 9_900_000 }], fills);
    expect(endedOf(later, none)).toBeNull();
    expect(endedOf(later, { ...none, market: 'ETH-PERP' })).not.toBeNull();
    expect(endedOf(null, none)).toBeNull();
  });

  // Catches: a fill that is lost, or counted twice, where several at one price are one line.
  it('keeps the whole size when fills at the same price become one line', () => {
    const fills = [
      fill({ id: 'a', size: '0.1' }),
      fill({ id: 'b', size: '0.2', at: T + 100 }),
      fill({ id: 'c', size: '0.3', price: '3001' }),
      fill({ id: 'd', size: '0.6', side: 'sell', price: '3001' }),
      fill({ id: 'e', size: '0.05', side: 'sell', price: '3001', at: T + 60_000 }),
    ];
    const lines = fillLines(fills);
    expect(lines.map((x) => [x.side, x.size, x.price])).toEqual([
      ['buy', '0.3', '3000'],
      ['buy', '0.3', '3001'],
      ['sell', '0.6', '3001'],
      ['sell', '0.05', '3001'],
    ]);
    for (const side of ['buy', 'sell'] as const) {
      const sum = (all: readonly { side: string; size: string }[]) => add('0', ...all.filter((x) => x.side === side).map((x) => x.size));
      expect(sum(lines)).toBe(sum(fills));
    }
  });
});
