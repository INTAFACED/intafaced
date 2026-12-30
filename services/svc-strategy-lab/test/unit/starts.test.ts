/** What somebody would have had who began a test on another day. */
import { parseAmount } from '@intafaced/money-math';
import { expect, it } from 'vitest';
import type { EngineResult, EngineTrade } from '../../src/engine/run.js';
import { startsOf, type Starts } from '../../src/engine/starts.js';

const DAY = 86_400_000;
const a = parseAmount;
const iso = (day: number): string => new Date(day * DAY).toISOString();
/** It opens on day `opens`, and the days after it end with the money in `marks` until it closes with `net`. */
interface Held {
  readonly opens: number;
  readonly marks?: readonly string[];
  readonly net: string;
}
/** Daily candles from $1,000. */
function of(held: readonly Held[], grows: boolean, days = 90, more: Partial<EngineResult> = {}): Starts | null {
  let money = a('1000');
  const closes = Array.from({ length: days }, () => 0n);
  let from = 0;
  for (const { opens, marks = [], net } of held) {
    closes.fill(money, from, opens);
    marks.forEach((m, i) => (closes[opens + i] = a(m)));
    money += a(net);
    from = opens + marks.length;
  }
  closes.fill(money, from);
  return startsOf({
    result: {
      trades: held.map((h) => ({ entry: { at: h.opens * DAY }, net: a(h.net) }) as EngineTrade),
      equity: closes.map((m, i) => ({ t: i * DAY, money: m })),
      skipped: [],
      ranOutAt: null,
      ...more,
    },
    start: a('1000'),
    spanMs: DAY,
    grows,
  });
}

// Catches: somebody who begins later being given the gains from before they came, or a share of money they never had.
it('counts only the trades that open after somebody began', () => {
  // Day 10 doubles it, day 50 loses a tenth of what is there.
  const two = [
    { opens: 10, net: '1000' },
    { opens: 50, net: '-200' },
  ];
  expect(of(two, true)).toEqual({
    days: 30,
    later: '900',
    all: 61,
    // Whoever began on days 0 to 10 had the first trade within 30 days, and on days 21 to 50 the second one.
    up: 11,
    down: 30,
    worst: { day: iso(21), percent: '-10' },
  });
  // The same dollars in each trade: what one made isn't in the next.
  expect(of(two, false)).toMatchObject({ later: '800', worst: { percent: '-20' } });
});

// Catches: a trade that is still open after the 30 days counting with an end that hadn't happened by then.
it('counts a trade that is still open with its worth on that day', () => {
  // Opened on day 20 and held for 40 days: it stands $50 higher all that time, and only its last day loses $300.
  const long = [{ opens: 20, marks: Array.from({ length: 40 }, () => '1050'), net: '-300' }];
  expect(of(long, true)).toMatchObject({
    // It opened before day 30, so whoever came then had no trade at all.
    later: '1000',
    // Who began on days 0 to 20: 30 days after, on days 30 to 50, it stood at $1,050.
    up: 21,
    down: 0,
    worst: null,
  });
});

// Catches: a figure for a test that can't show it, or for money that was gone.
it('says nothing where nobody can tell', () => {
  expect(of([{ opens: 10, net: '50' }], true, 59)).toBeNull();
  expect(of([], true)).toBeNull();
  expect(of([{ opens: 10, net: '50' }], true, 90, { skipped: [{ at: 0, why: 'not enough money' }] })).toBeNull();
  expect(of([{ opens: 10, net: '50' }], true, 90, { ranOutAt: 5 })).toBeNull();
  expect(
    of(
      [
        { opens: 10, net: '-1000' },
        { opens: 20, net: '5' },
      ],
      false,
    ),
  ).toBeNull();
});
