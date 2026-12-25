import { describe, expect, it } from 'vitest';
import type { Line } from '../../plug/money.ts';
import { paidOn, rowsOf } from './happened.ts';

const at = (day: number, h: number, m = 0): number => new Date(2026, 11, day, h, m).getTime();
let n = 0;
const line = (what: Line['what'], t: number, market: string, words: string = what): Line => ({
  id: `l${n++}`,
  at: t,
  what,
  words,
  market,
  amount: '-0.01',
  more: null,
  asset: 'USDC',
  effect: '-0.01',
  fee: '0',
  where: null,
  state: 'done',
});
/** Newest first: today two hours of funding on two coins, yesterday a whole day of it with two trades in between. */
const lines = [
  ...[1, 0].flatMap((h) => ['ETH', 'SOL'].map((m) => line('funding', at(25, h), m))),
  ...Array.from({ length: 24 }, (_, i) => 23 - i).flatMap((h) => [
    ...(h === 14 ? [line('trade', at(24, 14, 30), 'BTC', 'BTC bought')] : []),
    line('funding', at(24, h), 'ETH'),
    ...(h === 3 ? [line('trade', at(24, 2, 59), 'SOL', 'SOL closed'), line('funding', at(24, 2, 59), 'SOL')] : []),
  ]),
];

// Catches: 24 payments of five cents a day between the trades, which filled the phone's whole first screen and hid what somebody did (25 Dec 2026).
it('gathers the funding of a day into one line at its end, and loses no payment', () => {
  const rows = rowsOf(lines, 'day');
  expect(rows.map((r) => [new Date(r.at).getDate(), r.of[0]!.what, r.of.length])).toEqual([
    [25, 'funding', 4],
    [24, 'trade', 1],
    [24, 'trade', 1],
    [24, 'funding', 24],
  ]);
  expect(paidOn(rows[0]!.of)).toEqual({ markets: ['ETH', 'SOL'], times: 2 });
  expect(new Set(rows.map((r) => r.key)).size).toBe(rows.length);
  // Catches: the funding of half a day, written as if it were the day's, because its older hours weren't read yet.
  expect(rowsOf(lines, 'day', true)).toEqual(rows.slice(0, -1));
  // The one payment that isn't in a line of its own came with the end of a trade, whose own line counts it.
  expect(rows.reduce((sum, r) => sum + r.of.length, 0)).toBe(lines.length - 1);
});

it('shows every hour, and every payment, to who asks for funding alone', () => {
  const alone = lines.filter((l) => l.what === 'funding');
  expect(rowsOf(alone, 'hour')).toHaveLength(2 + 25 - 1);
  expect(rowsOf(alone, 'each')).toHaveLength(alone.length);
});

describe('rowsOf per-market trade-close funding index', () => {
  it('drops funding within 60s of a same-market closed trade and keeps other markets and older funding', () => {
    const day = Date.UTC(2026, 11, 20, 12, 0, 0);
    const closed = line('trade', day, 'BTC-PERP', 'BTC long closed');
    const nearSame = line('funding', day - 30_000, 'BTC-PERP', 'Funding');
    const nearOther = line('funding', day - 30_000, 'ETH-PERP', 'Funding');
    const farSame = line('funding', day - 3_600_000, 'BTC-PERP', 'Funding');
    const rows = rowsOf([closed, nearSame, nearOther, farSame], 'day', false);
    expect(rows.map((r) => r.of.map((x) => x.id))).toEqual([[closed.id], [nearOther.id, farSame.id]]);
  });

  it('keeps near-close funding in hour and each modes', () => {
    const day = Date.UTC(2026, 11, 20, 12, 0, 0);
    const closed = line('trade', day, 'BTC-PERP', 'BTC long closed');
    const nearSame = line('funding', day - 10_000, 'BTC-PERP', 'Funding');
    expect(rowsOf([closed, nearSame], 'hour', false).map((r) => r.of.map((x) => x.id))).toEqual([[closed.id], [nearSame.id]]);
    expect(rowsOf([closed, nearSame], 'each', false).map((r) => r.of.map((x) => x.id))).toEqual([[closed.id], [nearSame.id]]);
  });

  it('matches marketless closes and funding within 60s identically to named markets', () => {
    const day = Date.UTC(2026, 11, 20, 12, 0, 0);
    const closed: Line = { ...line('trade', day, '', 'Position closed'), market: null };
    const near: Line = { ...line('funding', day - 10_000, '', 'Funding'), market: null };
    const far: Line = { ...line('funding', day - 120_000, '', 'Funding'), market: null };
    expect(rowsOf([closed, near, far], 'day', false).map((r) => r.of.map((x) => x.id))).toEqual([[closed.id], [far.id]]);
  });
});
