// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Candle, Known, Live, Market, Plug, Quote } from '../../../plug.ts';
import type { Hands } from '../parts.ts';
import { CITIES, FITS, hoursOf, sessionsIn } from './city-sessions.ts';
import './counts.ts';
import { FineCandles, pricesOf, profileOf } from './profile.ts';
import { Stage, type Ears } from './stage.ts';
import { DAY, HOUR, type Interval } from './steps.ts';

const partial = <T>(some: Partial<T>): T => some as T,
  live = <T>(value: T): Live<T> => {
    const known: Known<T> = { is: 'known', value, at: 0 };
    return { read: () => known, watch: () => () => {} };
  },
  MIN = 60_000,
  NIGHT: Candle = { t: 0, o: Number.NaN, h: Number.NaN, l: Number.NaN, c: Number.NaN, v: 0 };

// Catches: a session an hour off because one city changed its clocks and the other didn't yet.
it('keeps each city’s own hours through its daylight saving', () => {
  const on = (day: string): string[] => {
    const from = Date.parse(day);
    return sessionsIn(from, from + DAY)
      .filter((s) => s.day === from)
      .map((s) => `${s.of.name} ${new Date(s.from).toISOString().slice(11, 16)}-${new Date(s.to).toISOString().slice(11, 16)}`);
  };
  const winter = ['Asia 00:00-06:30', 'London 08:00-16:30', 'New York 14:30-21:00'],
    summer = ['Asia 00:00-06:30', 'London 07:00-15:30', 'New York 13:30-20:00'],
    between = ['Asia 00:00-06:30', 'London 08:00-16:30', 'New York 13:30-20:00'];
  expect(on('2027-01-04')).toEqual(winter);
  // New York changes on 14 March, London on 28 March. Back again: London on 31 October, New York on 7 November.
  expect([on('2027-03-13'), on('2027-03-14'), on('2027-03-27'), on('2027-03-28')]).toEqual([winter, between, between, summer]);
  expect([on('2027-10-30'), on('2027-10-31'), on('2027-11-06'), on('2027-11-07')]).toEqual([summer, between, between, winter]);
  expect(CITIES.map((c) => hoursOf(c, Date.parse('2027-07-05T12:00Z')).there)).toEqual(['09:00–15:30', '08:00–16:30', '09:30–16:00']);
});

/** The same again with whole numbers: every candle's volume lies evenly in rows of ten dollars. */
function second(list: readonly Candle[], from: number, to: number): { poc: number; low: number; high: number } {
  const rows = new Map<number, bigint>();
  for (const c of list) {
    if (c.t < from || c.t >= to || !c.v) continue;
    const n = (c.h - c.l) / 10;
    for (let i = 0; i < n; i++) rows.set(c.l / 10 + i, (rows.get(c.l / 10 + i) ?? 0n) + BigInt(c.v) / BigInt(n));
  }
  const first = Math.min(...rows.keys()),
    last = Math.max(...rows.keys()),
    at = (i: number): bigint => rows.get(i) ?? 0n,
    sum = (a: number, b: number): bigint => (a > b ? 0n : at(a) + sum(a + 1, b)),
    all = sum(first, last),
    most = [...rows.values()].reduce((a, b) => (a > b ? a : b)),
    poc = [...rows.keys()].find((i) => at(i) === most)!;
  let [low, high] = [poc, poc];
  while (sum(low, high) * 10n < all * 7n) {
    const up = at(high + 1) + at(high + 2),
      down = at(low - 1) + at(low - 2);
    if (high < last && (up >= down || low === first)) high = Math.min(last, high + 2);
    else low = Math.max(first, low - 2);
  }
  // An empty row at the edge belongs to nobody.
  while (!at(high)) high--;
  while (!at(low)) low++;
  return { poc: poc * 10 + 5, low: low * 10, high: (high + 1) * 10 };
}
const T0 = Date.parse('2027-01-04'),
  /** Three days of 15 minutes. Each candle is one to four rows tall and its volume can be shared by any of them. The range needs rows of ten dollars. */
  QUARTERS: readonly Candle[] = Array.from({ length: 3 * 96 - 20 }, (_, i) => {
    const l = 49_000 + 10 * ((i * i * 7 + i * 13) % 56),
      h = l + 10 * (1 + (i % 4));
    return i % 17 === 5 ? { ...NIGHT, t: T0 + i * 15 * MIN } : { t: T0 + i * 15 * MIN, o: l, h, l, c: h, v: 12 * (1 + ((i * 31) % 97)) };
  });

// Catches: a busiest price or a value area that is off, also with candles missing and with the last one still open.
it('comes to the same prices as a second sum in whole numbers', () => {
  const end = QUARTERS.at(-1)!.t;
  let n = 0;
  for (const s of sessionsIn(T0, end)) {
    const its = profileOf(QUARTERS, s.from, s.to, 1, '15m');
    if (!its || its.size !== 10) continue;
    expect(pricesOf(its), s.id).toEqual(second(QUARTERS, s.from, s.to));
    n++;
  }
  expect(n).toBeGreaterThan(6);
});

const [W, H] = [900, 400],
  sheet = (): HTMLCanvasElement => {
    const canvas = document.createElement('canvas'),
      c: unknown = new Proxy(
        {},
        {
          get: (_, name) =>
            name === 'canvas'
              ? canvas
              : name === 'measureText'
                ? (text: string) => ({ width: text.length * 7 })
                : () => ({ addColorStop: () => {} }),
          set: () => true,
        },
      );
    vi.spyOn(canvas, 'getContext').mockReturnValue(c as CanvasRenderingContext2D);
    return canvas;
  };
let stage: Stage | null = null,
  t = 0;
const frames = (n: number): void => {
  for (let i = 0; i < n; i++) stage!.frame((t += 16));
};
const open = (iv: Interval, of: (step: string) => readonly Candle[], replayAt?: number): Stage => {
  const host = document.body.appendChild(document.createElement('div')),
    sheets = [sheet(), sheet(), sheet()] as const;
  Object.defineProperties(host, { clientWidth: { value: W }, clientHeight: { value: H } });
  host.getBoundingClientRect = () => new DOMRect(0, 0, W, H);
  host.append(...sheets);
  stage = new Stage(
    host,
    [...sheets],
    partial<Plug>({
      candles: (_, step) => Object.assign(live(of(step)), { older: () => Promise.resolve(false) }) as never,
      quote: () => live(partial<Quote>({ mark: '49000', last: '49000' })),
      positions: live([]),
      orders: live([]),
      fills: live([]),
      book: () => live({ bids: [], asks: [], spread: '0', mid: '49000' }),
      ...(replayAt === undefined ? {} : { replayAt }),
    }),
    partial<Market>({ id: 'X-PERP', base: 'X', priceStep: () => '1', sizeStep: '0.1' }),
    { iv, style: 'candles', scale: 'linear', volume: false, mine: true, studies: [], vs: [], profile: 'sessions' },
    partial<Ears>({
      hands: partial<Hands>({ held: live(null) }),
      still: true,
      say: () => {},
      tool: () => {},
      write: () => {},
      drawn: () => {},
    }),
  );
  frames(40);
  return stage;
};
beforeEach(() => {
  t = 0;
  vi.stubGlobal(
    'Path2D',
    class {
      rect() {}
      moveTo() {}
      lineTo() {}
      closePath() {}
    },
  );
});
afterEach(() => {
  stage?.end();
  stage = null;
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// Catches: a price for an alert or a limit order that isn't the one the chart says, and a replay that knows what came later.
it('gives the exact price of the line under the pointer, and in a replay counts nothing after the candle that is shown', () => {
  const now = QUARTERS.at(-1)!.t + 5 * MIN,
    one = open('15m', () => QUARTERS, now),
    last = QUARTERS.length - 1,
    { of, its } = one.traded.sessionAt(last)!,
    at = second(QUARTERS, of.from, of.to);
  expect([pricesOf(its), one.traded.noSession.read()]).toEqual([at, null]);
  const middle = one.xAt(of.from) + 20;
  expect(one.lineNear(middle, one.yAt(at.poc) + 1)).toBe(String(at.poc));
  expect(one.lineNear(middle, one.yAt(at.poc) + 200)).toBeNull();

  const london = sessionsIn(T0 + DAY, T0 + 2 * DAY).find((s) => s.of.id === 'london' && s.day === T0 + DAY)!,
    until = london.from + 2 * HOUR;
  one.play(
    { until, marks: [], trade: { from: london.from - HOUR, to: london.to, entry: 49_000, long: true } },
    { from: london.from - 6 * HOUR, to: london.to },
  );
  frames(40);
  const shown = one.traded.sessionAt(last)!;
  expect([shown.of.id, shown.open]).toEqual([london.id, true]);
  expect(pricesOf(shown.its)).toEqual(second(QUARTERS, london.from, until + 1));
});

// Catches: hours that begin in the middle of a longer candle and are filled with what was traded before them, and a start that is made up.
it('reads candles that fit into the hours, and draws no session whose beginning they don’t reach', async () => {
  vi.useFakeTimers({ now: T0 + 3 * DAY });
  const hours = Array.from({ length: 72 }, (_, i) => ({ t: T0 + i * HOUR, o: 49_000, h: 49_500, l: 49_000, c: 49_100, v: 5_000 })),
    since = T0 + 2 * DAY + 10 * HOUR,
    one = open('1h', (step) => (step === '1h' ? hours : step !== '5m' ? [] : QUARTERS.filter((c) => c.t >= since)));
  expect([one.traded.sessionAt(71), one.traded.noSession.read()]).toEqual([null, 'coming']);
  await vi.advanceTimersByTimeAsync(400);
  one.repaint();
  frames(40);
  // Tokyo and London had opened by then. Only New York is whole.
  const { of, its } = one.traded.sessionAt(71)!;
  expect([of.of.id, its.step, its.since]).toEqual(['newyork', '5m', null]);
  expect(pricesOf(its)).toEqual(second(QUARTERS, of.from, of.to));
  expect(one.traded.sessionAt(0)!.of.of.id).toBe('newyork');
});

// Catches: "Loading candles…" that stands there for good: on a chart of one minute, whose own candles nobody else asks for, and for hours from longer ago
// than the exchange lists candles that are fine enough.
it('fetches what the finest chart lacks itself, and says when older ones can’t come', async () => {
  vi.useFakeTimers({ now: T0 + 3 * DAY });
  const minute = (from: number): Candle[] =>
    Array.from({ length: (T0 + 3 * DAY - from) / MIN }, (_, i) => ({ t: from + i * MIN, o: 100, h: 110, l: 100, c: 105, v: 1 }));
  let list = minute(T0 + 3 * DAY - 4 * HOUR);
  const older = vi.fn(() => {
      list = minute(T0 + 2 * DAY + 14 * HOUR);
      return Promise.resolve(true);
    }),
    plug = (read: () => readonly Candle[], more: () => Promise<boolean>): Plug =>
      partial<Plug>({
        candles: () => ({ read: () => ({ is: 'known', value: read(), at: 0 }), watch: () => () => {}, older: more }) as never,
      }),
    now = T0 + 3 * DAY,
    from = T0 + 2 * DAY + 14.5 * HOUR,
    own = { list, step: '1m' as const },
    fine = new FineCandles(
      plug(() => list, older),
      'X-PERP',
      () => {},
    );
  expect(fine.within(FITS, from, now, own)).toMatchObject({ more: true });
  await vi.advanceTimersByTimeAsync(400);
  expect(older).toHaveBeenCalledOnce();
  const has = fine.within(FITS, from, now, own);
  expect([has.list[0]!.t <= from, has.step]).toEqual([true, '1m']);
  fine.end();

  const listed = Array.from({ length: 5_000 }, (_, i) => ({ t: now - (5_000 - i) * 15 * MIN, o: 100, h: 110, l: 100, c: 105, v: 1 })),
    none = vi.fn(() => Promise.resolve(false)),
    far = new FineCandles(
      plug(() => listed, none),
      'X-PERP',
      () => {},
    ),
    hours = { list: [{ t: now - 90 * DAY, o: 1, h: 1, l: 1, c: 1, v: 1 }], step: '1h' as const };
  expect(far.within(FITS, now - 80 * DAY, now, hours).more).toBe(true);
  await vi.advanceTimersByTimeAsync(400);
  expect(far.within(FITS, now - 80 * DAY, now, hours)).toMatchObject({ more: false, step: '15m' });
  expect(none).not.toHaveBeenCalled();
  far.end();
});
