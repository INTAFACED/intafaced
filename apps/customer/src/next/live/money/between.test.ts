import { describe, expect, it } from 'vitest';
import { str, ZERO } from '../../../data/decimal';
import { between, stands, type BetweenIn, type BetweenKept, type Still } from './between';
import { closeAt, near, ofCandles, ofPast } from './closes';
import { ago, d, DAY, input, iso, moved, NOW, past } from './month.testkit';
import { changeOf, holed, joinedUntil, madeOf, unread, within } from './past';

/** What a BTC cost at the end of each day. The month's one futures trade ran from 15 to 10 days ago. */
const ENDS: Record<number, string> = { 15: '90000', 14: '90500', 13: '90600', 12: '90700', 11: '90800' };
const btc = (without: readonly number[] = []) => {
  const days = Array.from({ length: 25 }, (_, i) => 24 - i).filter((left) => !without.includes(left));
  const at = (left: number) => ENDS[left] ?? '91000';
  const rows = days.map((left) => ({
    openAt: iso(ago(left + 1)),
    openPrice: at(left + 1),
    highPrice: '92000',
    lowPrice: '90000',
    closePrice: at(left),
    baseVolume: '1',
  }));
  return [ofCandles(rows, DAY, NOW)];
};
const month: BetweenIn = { now: NOW, made: input.made, drift: ZERO, open: [], moved, closes: () => btc(), every: DAY };
const days = (more: Partial<BetweenIn> = {}) =>
  new Map(between({ ...month, ...more }).map((one) => [(NOW - one.at) / DAY, str(d('18.8') - one.until)]));

describe('the time between two records of the exchange', () => {
  // Catches: a trade, its fee or its funding counted on the wrong side of a moment. The sum over the whole month would still be right.
  it('knows what trading had made at each close, to the last digit', () => {
    const made = days();
    // 0.01 bought at 90,000 for a fee of 0.41, and 0.37 of funding twelve days ago
    expect([15, 14, 13, 12, 11, 10].map((left) => made.get(left))).toEqual(['-0.41', '4.59', '5.59', '6.22', '7.22', '18.8']);
    expect([17, 5].map((left) => made.get(left))).toEqual(['0', '18.8']);

    const { moments } = past({ made: between(month) });
    expect(moments.length).toBeGreaterThan(24);
    for (const one of moments) {
      const { from, to, deposits, withdrawals, trading, coins, funding, fees } = changeOf(moments[0]!, one);
      expect([deposits, withdrawals, trading, coins, funding, fees].reduce((sum, part) => sum + d(part), ZERO)).toBe(d(to) - d(from));
    }
  });

  // Catches: a missing price filled in from a neighbour, and a list that lacks a trade used all the same. Both draw a line that looks right.
  it('leaves a moment out where a price or a trade is missing, or where the exchange’s record says something else', () => {
    // the candles were only read from the one on that ended 12 days ago
    const short = days({ closes: () => btc([24, 23, 22, 21, 20, 19, 18, 17, 16, 15, 14, 13]) });
    expect([14, 13, 12].map((left) => short.get(left))).toEqual([undefined, undefined, '6.22']);
    expect(short.get(5)).toBe('18.8');

    const records = month.made.map((one) => one.at);
    expect(between({ ...month, moved: moved.filter((one) => one.id !== 'BTC-PERP-15') }).map((one) => one.at)).toEqual(records);
    const other = input.made.map((one) => (one.at === ago(11) ? { ...one, until: one.until + d('50') } : one));
    const beside = days({ made: other });
    expect([14, 12, 10].map((left) => beside.has(left))).toEqual([false, false, false]);
    expect(beside.has(8)).toBe(true);
  });

  // Catches: a line that stays empty for weeks because one trade began before the exchange's list does, or one drawn over a trade that is missing.
  it('counts a trade that began before the list, once the way back ends at what its oldest fill found', () => {
    const found = (before: string) =>
      moved
        .filter((one) => one.id !== 'BTC-PERP-15')
        .map((one) => (one.id === 'BTC-PERP-10' ? { ...one, traded: { ...one.traded!, before: d(before) } } : one));
    const made = days({ moved: found('0.01') });
    expect([14, 13, 12, 11, 10].map((left) => made.get(left))).toEqual(['4.59', '5.59', '6.22', '7.22', '18.8']);
    expect(between({ ...month, moved: found('0.02') })).toEqual(month.made);
  });

  // Catches: the first of the month worth some dollars more or less at every look. A trade is open, and its price and the dollars come in two reads.
  it('keeps what a day that is over was worth, whichever of the price and the dollars was read later', () => {
    const still: Still = { made: new Map() };
    const open = (mark: string) => [{ market: 'BTC-PERP', size: d('0.01'), mark: d(mark) }];
    // the trade of 15 days ago never closed: it cost 900.41, and 0.37 of funding
    const own = moved.filter((one) => one.id !== 'BTC-PERP-10');
    const records = madeOf([
      [
        { at: iso(ago(25)), value: '0' },
        { at: iso(ago(11)), value: '7.22' },
        { at: iso(ago(0.001)), value: '19.22' },
      ],
    ]);
    const look = (mark: string, dollars: string, together: boolean, list = own, whose = 'ann') => {
      const made = between({ ...month, made: records, drift: d(dollars), open: open(mark), moved: list });
      const all = stands(made, { now: NOW, records, end: d('19.22'), together, still, whose });
      return [14, 12].map((left) => str(d('19.22') - (all.find((one) => one.at === ago(left))?.until ?? ZERO)));
    };
    // at 92,000 both: 19.22 made. Then the price is 100 on and the dollars aren't, and the other way round
    expect(look('92000', '0', true)).toEqual(['4.59', '6.22']);
    expect(look('92100', '0', false)).toEqual(['4.59', '6.22']);
    expect(look('92000', '1', false)).toEqual(['4.59', '6.22']);
    // a fill of this minute that isn't listed yet
    expect(look('92000', '0', true, moved)).toEqual(['4.59', '6.22']);
    // two reads that don't belong together say something, and it stays only from two that do
    expect(look('92100', '0', false, own, 'ben')).toEqual(['3.59', '5.22']);
    expect(look('92100', '1', true, own, 'ben')).toEqual(['4.59', '6.22']);
  });

  // Catches: what they made since their last visit counted from another moment than the one that is named beside it.
  it('counts from the moment they last looked, at the prices they saw', () => {
    const at = ago(12.3);
    const made = between({ ...month, seen: { at, price: () => d('90650') } });
    expect(str(d('18.8') - made.find((one) => one.at === at)!.until)).toBe('6.09');
  });

  // Catches: "Since you left $0.00" over a stop that filled seconds after they left, because the exchange made a record just then (#22003).
  it('keeps that moment beside a record of the exchange only when they traded between the two', () => {
    const price = () => d('91900');
    const made = (left: number, record: number) => {
      const all = between({
        ...month,
        made: [...input.made, { at: record, until: ZERO }].sort((a, b) => a.at - b.at),
        seen: { at: left, price },
      });
      return all.find((one) => one.at === left)?.until;
    };
    // ten days ago 0.01 was sold at 92,000 for a fee of 0.42, and 18.8 made in all
    expect(str(d('18.8') - made(ago(10) - 20_000, ago(10) + 20_000)!)).toBe('18.22');
    expect(made(ago(10) + 10_000, ago(10) + 30_000)).toBeUndefined();
  });

  it('reuses the walk across steady-state ticks and invalidates on moved, open size, closes or grid boundary changes', () => {
    let closeCalls = 0;
    const candles = btc();
    const closes = () => {
      closeCalls += 1;
      return candles;
    };
    const openPos = (mark: string, size = '0.01') => [{ market: 'BTC-PERP', size: d(size), mark: d(mark) }];
    const own = moved.filter((one) => one.id !== 'BTC-PERP-10');
    const records = madeOf([
      [
        { at: iso(ago(25)), value: '0' },
        { at: iso(ago(11)), value: '7.22' },
        { at: iso(ago(0.001)), value: '19.22' },
      ],
    ]);
    const kept: BetweenKept = {};
    const midDay = NOW + 60_000;
    const run = (over: Partial<BetweenIn>) => {
      const input: BetweenIn = {
        now: midDay,
        made: records,
        drift: ZERO,
        open: openPos('92000'),
        moved: own,
        closes,
        every: DAY,
        ...over,
      };
      const cached = between(input, kept);
      const saved = closeCalls;
      const fresh = between(input);
      closeCalls = saved;
      expect(cached).toEqual(fresh);
      return cached;
    };

    const first = run({});
    expect(closeCalls).toBeGreaterThan(0);
    closeCalls = 0;

    // Steady-state 2s tick inside the same grid bucket: mark + drift move together (same all - drift) -> O(1) hit, zero close lookups.
    const sameDelta = run({ now: midDay + 2_000, open: openPos('92100'), drift: d('1') });
    expect(closeCalls).toBe(0);
    expect(sameDelta).toBe(first);

    // Slight rounding drift in all - drift (e.g. 0.000001) -> still reuses the prepared walk with zero close lookups!
    run({ now: midDay + 4_000, open: openPos('92100'), drift: d('1.000001') });
    expect(closeCalls).toBe(0);

    // Crossing the next grid boundary or changing open size / moved / closes invalidates the walk and matches fresh.
    run({ now: midDay + DAY });
    expect(closeCalls).toBeGreaterThan(0);
    closeCalls = 0;
    run({ now: midDay + DAY, moved: [...own] });
    expect(closeCalls).toBeGreaterThan(0);
    let freshCloseCalls = 0;
    run({
      now: midDay + DAY,
      closes: () => {
        freshCloseCalls += 1;
        return candles;
      },
    });
    expect(freshCloseCalls).toBeGreaterThan(0);
  });
});

describe('what markets cost, in one answer for all of them', () => {
  // Catches: a price at another time than its candle's, above all after a time in which nobody traded.
  it('knows the same prices as a market’s own candles, and none at all once its lists don’t match', () => {
    const steps = [0, 1, 4, 5];
    const rows = steps.map((n) => ({
      openAt: iso(ago(9 - n)),
      openPrice: `${100 + n}`,
      highPrice: `${110 + n}.5`,
      lowPrice: `${90 + n}`,
      closePrice: `${101 + n}.25`,
      baseVolume: '1',
    }));
    const list = (of: 'openPrice' | 'highPrice' | 'lowPrice' | 'closePrice') => rows.map((one) => one[of]).join(' ');
    const lists = { open: list('openPrice'), high: list('highPrice'), low: list('lowPrice'), close: list('closePrice') };
    const together = { from: iso(ago(9)), at: steps.join(' '), ...lists };
    expect(ofPast(together, DAY, NOW)).toEqual(ofCandles(rows, DAY, NOW));
    expect(ofPast({ ...together, at: '0 1 4' }, DAY, NOW).rows).toEqual([]);
    expect(ofPast({ from: iso(NOW), at: '', open: '', high: '', low: '', close: '' }, DAY, NOW).rows).toEqual([]);

    const all = [ofPast(together, DAY, NOW)];
    expect([closeAt(all, ago(4)), near(all, ago(3.5))?.price]).toEqual([d('105.25'), d('105.625')]);
  });
});

describe('a time that nobody knows', () => {
  it('leaves the line open after a hole', () => {
    const hour = 3_600_000;
    const line = [0, 1, 3, 3.5].map((t) => ({ t: t * hour, v: 1 }));
    expect(holed(line, 1.1 * hour).map((one) => one.gap ?? false)).toEqual([false, false, true, false]);
  });

  // Catches: the past of a copied account as a handful of lonely dots, because the exchange it comes from keeps one point a week of it.
  it('joins what was recorded before an account was copied, and names nothing in between', () => {
    const line = holed(
      [0, 7, 14, 40, 41, 48].map((t) => ({ t: t * DAY, v: t })),
      1.25 * DAY,
    );
    expect(joinedUntil(line, 41 * DAY)).toEqual([
      { t: 0, v: 0 },
      { t: 7 * DAY, v: 7, thin: true },
      { t: 14 * DAY, v: 14, thin: true },
      // nobody recorded anything for longer than that exchange ever leaves open
      { t: 40 * DAY, v: 40, gap: true },
      { t: 41 * DAY, v: 41 },
      // after the copy it is our own record, and a hole in that is one
      { t: 48 * DAY, v: 48, gap: true },
    ]);
  });

  // Catches: the sum of nine days called a week, or that of three days called a month, because nothing nearer was known.
  it('says why it doesn’t know what a range brought when its beginning is missing', () => {
    expect(within(past(), '1W')[0]!.t).toBe(ago(9));
    expect(unread(past(), '1W')).toBe('Some prices of that time are missing.');
    expect(unread(past({ made: between(month) }), '1W')).toBeNull();
    expect(unread(past({ known: [{ from: ago(7), words: 'Not listed before then.' }] }), '1M')).toBe('Not listed before then.');
    // the account is younger than the range: before its first record there was nothing
    expect(
      unread(
        past({
          made: madeOf([
            [
              { at: iso(ago(3)), value: '18.8' },
              { at: iso(NOW), value: '18.8' },
            ],
          ]),
        }),
        '1M',
      ),
    ).toBeNull();
  });
});
