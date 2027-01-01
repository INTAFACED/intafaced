/** A trade that goes out over time, in one line of Search. TEST figures. */
import { expect, it } from 'vitest';
import type { Draft, Holding, Known, Live, Market, Plug, Position, Said } from '../../plug.ts';
import type { Seen } from './rows.ts';
import { overTime, readOverTime, spreads } from './over-time.ts';

const partial = <T>(some: Partial<T>): T => some as T;
const live = <T>(value: T): Live<T> => {
  const now: Known<T> = { is: 'known', value, at: 0 };
  return { read: () => now, watch: () => () => {} };
};
const seen = (held: readonly Partial<Position>[] = [], more: Partial<Plug> = {}): Seen =>
  partial<Seen>({
    plug: partial<Plug>({
      mode: 'practice',
      spreads: partial<NonNullable<Plug['spreads']>>({}),
      holdings: live<readonly Holding[]>([]),
      markets: live([partial<Market>({ id: 'BTC-PERP', base: 'BTC' })]),
      positions: live(held.map((p) => partial<Position>(p))),
      ...more,
    }),
  });
const OPEN: Draft = {
  do: 'open',
  market: 'BTC-PERP',
  side: 'long',
  size: { in: 'quote', amount: '250000' },
  kind: 'market',
  stop: 'none',
  target: 'none',
};
function read(line: string, s = seen(), draft: Draft | null = OPEN) {
  const asked: string[] = [],
    said: Said | null = readOverTime(s, line, (x) => {
      asked.push(x);
      return { draft, parts: [], problems: [], next: ['buy btc $5 no stop'] };
    });
  return { asked, said };
}

// Catches: another time, or another trade, than was typed.
it.each([
  ['buy $250000 BTC over 30 minutes', 'buy $250000 btc', 30],
  ['long BTC $250000 TWAP 30m', 'long btc $250000', 30],
  ['long btc 5000 over the next 2 hours', 'long btc 5000', 120],
  ['twap buy btc $5000 over an hour', 'buy btc $5000', 60],
  ['short eth $900 twap over 45 min', 'short eth $900', 45],
  ['spread buy btc $5000 over half an hour', 'buy btc $5000', 30],
  ['long btc $5000 twap', 'long btc $5000', null],
  ['30m twap long btc $5000 stop 59500', 'long btc $5000 stop 59500', 30],
  ['a 1 hour twap buy btc $5000', 'buy btc $5000', 60],
  ['long btc $5000 45 min twap', 'long btc $5000', 45],
])('“%s”', (line, stem, minutes) => expect(overTime(line)).toMatchObject({ stem, minutes }));
it.each([
  '30m twap long btc $5000 over 45 min',
  'how did btc do over 30 minutes',
  'long btc 5000 stop 2%',
  'fees over 30 days',
  'buy btc 1h',
  'btc over 60000',
])('“%s” is something else', (line) => expect(overTime(line)).toBeNull());
it('makes the trade in pieces, with nothing beside it', () => {
  const { asked, said } = read('buy $250000 BTC no stop over 30 minutes');
  expect(asked).toEqual(['long $250000 btc no stop']);
  expect(said?.draft).toEqual({ ...OPEN, cover: 'no', spread: { minutes: 30, vary: false } });
});
it.each([
  'long btc $250000 stop 59500 over 30 minutes',
  'long btc $250000 over 30 minutes stop at 59500',
  'buy $250000 btc sl 59500 twap 30m',
  '30m twap long btc $250000 stop 59500',
])('keeps the stop of “%s”', (line) => {
  const { asked, said } = read(line, seen(), { ...OPEN, stop: '59500' });
  expect(asked[0]).toMatch(/^long .*59500/);
  expect(asked[0]).not.toMatch(/no stop/);
  expect(said?.draft).toEqual({ ...OPEN, stop: '59500', cover: 'no', spread: { minutes: 30, vary: false } });
});
// Catches: a trade without a stop that nobody asked for. Where it ends is asked, and each answer goes out over the same time.
it('never leaves the stop out by itself', () => {
  const { asked, said } = read('buy $250000 btc over 30 minutes', seen(), null);
  expect(asked).toEqual(['long $250000 btc']);
  expect([said?.draft, said?.next]).toEqual([null, ['buy btc $5 no stop over 30 minutes']]);
  expect(read('buy $250000 btc over 30 minutes').said?.draft).toBeNull();
});
// Catches: a stop or a target that the reader found, or missed, dropped without a word.
it('says no more and no less than was typed', () => {
  expect(read('long btc $250000 stop 59500 over 30 minutes').said?.draft).toBeNull();
  expect(read('buy $250000 btc no stop over 30 minutes', seen(), { ...OPEN, target: '70000' }).said?.draft).toBeNull();
  expect(read('buy $250000 btc no stop over 30 minutes', seen(), { ...OPEN, stop: '59500' }).said?.draft).toBeNull();
});
// Catches: a trade that goes out at once, or without what was said for it, because it can't be done over time.
it.each([
  ['long btc $5000 target 90000 over 30 minutes', /carries a stop, and no other price/],
  ['long btc $5000 at 90000 over 30 minutes', /carries a stop, and no other price/],
  ['long btc $5000 stop 2% at 90000 over 30 minutes', /carries a stop, and no other price/],
  ['long btc $5000 stop 2% take profit 90000 over 30 minutes', /carries a stop, and no other price/],
  ['long btc $5000 with a 2% trailing stop over 30 minutes', /carries a stop, and no other price/],
  ['close btc over 30 minutes', /A close goes at once/],
  ['long btc $5000 twap', /Over how long\?/],
  ['long btc $5000 over 2 minutes', /From|from 5 minutes to 3 hours/],
  ['long btc $5000 over 5 hours', /from 5 minutes to 3 hours/],
])('“%s” isn’t made', (line, why) => {
  const { said, asked } = read(line);
  expect(said?.draft).toBeNull();
  expect(said?.problems[0]?.words).toMatch(why);
  expect(asked).toEqual([]);
});
// Catches: a sale of the coin somebody owns, made into a short that leaves the coin where it is.
it('never makes a short out of a coin that is owned', () => {
  const short: Draft = { ...OPEN, side: 'short' },
    owns = (amount: string): Seen => seen([], { holdings: live([partial<Holding>({ asset: 'BTC', where: 'wallet', amount })]) });
  for (const [line, who] of [
    ['sell $500 of btc over 30 minutes', owns('0.2')],
    ['sell $500 of my btc over 30 minutes', seen()],
    ['sell $500 of btc over 30 minutes', seen([], { holdings: { read: () => ({ is: 'unknown', why: '' }), watch: () => () => {} } })],
  ] as const) {
    const { said } = read(line, who, short);
    expect(said?.draft, line).toBeNull();
    expect(said?.next[0], line).toMatch(/^sell \$500 of (?:my )?btc$/);
  }
  for (const [line, who] of [
    ['sell $500 of btc no stop over 30 minutes', owns('0')],
    ['short $500 of btc no stop over 30 minutes', owns('0.2')],
  ] as const)
    expect(read(line, who, short).said?.draft, line).toMatchObject({ side: 'short', spread: { minutes: 30 } });
});
it('never closes an open trade in pieces, and is only where such orders are', () => {
  const { said } = read('buy $5000 btc no stop over 30 minutes', seen([{ market: 'BTC-PERP', side: 'short' }]));
  expect([said?.draft, said?.problems[0]?.words]).toEqual([null, 'You hold a short there, and this would close it. A close goes at once.']);
  const elsewhere: Partial<Plug>[] = [
    { spreads: undefined },
    { replayAt: 5 },
    { borrowed: partial<NonNullable<Plug['borrowed']>>({}) },
  ];
  expect(spreads(seen([], { mode: 'test' }))).toBe(true);
  for (const more of elsewhere) {
    expect(spreads(seen([], more))).toBe(false);
    expect(read('buy $5000 btc over 30 minutes', seen([], more)).said).toBeNull();
  }
});
