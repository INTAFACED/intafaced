// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Candle, Known, Plug } from '../../../plug.ts';
import { Anchors, drawAnchored, lineAt, type Run, valuesAt } from './anchors.ts';
import './counts.ts';
import { begun, type Drawing, grips, movesBy, type Paper } from './drawings.ts';
import { HOUR, places } from './steps.ts';

const partial = <T>(some: Partial<T>): T => some as T,
  T0 = Date.UTC(2027, 0, 1),
  MIN = 60_000;
const market = (n: number, step: number, from = T0): Candle[] =>
  Array.from({ length: n }, (_, i) => {
    const c = 95_000 + 400 * Math.sin(i / 7) + 90 * Math.cos(i * 1.3);
    return { t: from + i * step, o: c - 20, h: c + 31, l: c - 44, c, v: 1 + ((i * 37) % 91) / 10 };
  });
/** Everything paid divided by everything traded, added up anew for one candle. */
const plainly = (list: readonly Candle[], from: number, to: number): number => {
  const those = list.filter((c) => c.t >= from && c.t <= to && c.c === c.c),
    traded = those.reduce((sum, c) => sum + c.v, 0);
  return those.reduce((sum, c) => sum + (c.v / traded) * ((c.h + c.l + c.c) / 3), 0);
};
const since = (t: number, more: Partial<Drawing> = {}): Drawing => ({ ...begun('a', 'vwap', [{ t, p: 1 }]), ...more });
let held: Partial<Record<string, readonly Candle[]>>;
const plug = partial<Plug>({
    candles: vi.fn<Plug['candles']>((_, step) => ({
      read: (): Known<readonly Candle[]> => ({ is: 'known', value: held[step] ?? [], at: 0 }),
      watch: () => () => {},
      older: () => Promise.resolve(false),
    })),
  }),
  make = (): Anchors => new Anchors(plug, 'X', () => {}),
  here = (list: readonly Candle[], more = {}) => ({ list, iv: '1h', whole: 1, until: Number.POSITIVE_INFINITY, ...more }),
  ran = (x: unknown): Run => {
    expect(typeof x).toBe('object');
    return x as Run;
  };
beforeEach(() => {
  held = {};
  vi.useFakeTimers();
});
afterEach(() => void vi.useRealTimers());

it('runs from the picked candle over a missing one to the one still open, on the chart’s own places', () => {
  const all = market(200, HOUR);
  all.splice(120, 2);
  const list = places(all, '1h'),
    its = make(),
    d = since(T0 + 50 * HOUR + 12 * MIN, { bands: 2 }),
    run = ran(its.of(d, here(list)));
  expect([run.start, run.end, run.before]).toEqual([50, 199, null]);
  expect([run.mean[49], run.mean[120]]).toEqual([Number.NaN, Number.NaN]);
  for (const i of [50, 119, 122, 199]) expect(run.mean[i]! / plainly(list, T0 + 50 * HOUR, list[i]!.t) - 1).toBeCloseTo(0, 11);
  // The last candle grows, and only the newest number with it.
  const last = list.at(-1)!,
    next = ran(its.of(d, here([...list.slice(0, -1), { ...last, c: last.c + 300, h: last.h + 300, v: last.v + 9 }])));
  expect(next.mean[198]).toBe(run.mean[198]);
  expect(next.mean[199]).toBeGreaterThan(run.mean[199]!);
  const [mean, up, down, up2] = valuesAt(d, run, 150) as [number, number, number, number];
  expect(valuesAt(d, run, 150)).toHaveLength(5);
  expect(up - mean).toBeCloseTo(mean - down, 8);
  expect(up2 - mean).toBeCloseTo(2 * (up - mean), 8);
});
// Catches: a past day that is played back and already shows what came after it.
it('says the same and shows nothing after the candle of a replay, whatever came later', () => {
  const list = market(200, HOUR),
    until = T0 + 130 * HOUR + 5,
    d = since(T0 + 50 * HOUR),
    now = ran(make().of(d, here(list, { until }))),
    then = ran(make().of(d, here(list.slice(0, 131)))),
    other = ran(
      make().of(
        d,
        here(
          list.map((c, i) => (i > 130 ? { ...c, c: 1, v: 1e9 } : c)),
          { until },
        ),
      ),
    );
  expect(now.end).toBe(130);
  expect([...now.mean.slice(0, 131)]).toEqual([...then.mean]);
  expect([...other.mean]).toEqual([...now.mean]);
  expect([...now.mean.slice(131), ...now.deviation.slice(131)].every((v) => v !== v)).toBe(true);
  expect(ran(make().of(since(T0 + 150 * HOUR), here(list, { until }))).end).toBeLessThan(150);
});
it('counts what the chart’s candles don’t reach on coarser ones, no candle twice, and says so', async () => {
  const fine = market(60 * 24 * 10, MIN),
    chart = fine.slice(-500),
    its = make(),
    from = T0 + 60 * HOUR,
    at = here(chart, { iv: '1m' });
  held = {
    '5m': market(60 * 24 * 2, 5 * MIN).map((c, k) => {
      const of = fine.slice(k * 5, k * 5 + 5);
      return {
        ...c,
        h: Math.max(...of.map((x) => x.h)),
        l: Math.min(...of.map((x) => x.l)),
        c: of.at(-1)!.c,
        v: of.reduce((n, x) => n + x.v, 0),
      };
    }),
  };
  expect(its.of(since(from), at)).toBe('coming');
  await vi.advanceTimersByTimeAsync(400);
  const run = ran(its.of(since(from), at));
  expect(run.before).toBe('5m');
  const edge = Math.ceil(chart[0]!.t / (5 * MIN)) * 5 * MIN,
    both = [...held['5m']!.filter((c) => c.t < edge), ...chart.filter((c) => c.t >= edge)];
  expect(chart[run.start]!.t).toBe(edge);
  expect(run.mean.at(-1)! / plainly(both, from, Infinity) - 1).toBeCloseTo(0, 11);
  its.end();
});
it('is no line where nobody has candles from then', async () => {
  const its = make(),
    chart = here(market(100, HOUR));
  held = { '4h': market(10, 4 * HOUR) };
  const long = since(T0 - 20 * 24 * HOUR);
  expect(its.wants([long], chart)).toBe(true);
  its.of(long, chart);
  await vi.advanceTimersByTimeAsync(400);
  expect(its.of(long, chart)).toBe('short');
  expect(its.wants([since(T0 + HOUR)], chart)).toBe(false);
  its.end();
});
it('is taken by its start alone, and its line says its own price', () => {
  const list = market(100, HOUR),
    d = since(T0 + 20 * HOUR),
    run = ran(make().of(d, here(list))),
    s = partial<Paper>({
      vwap: () => run,
      at: (i) => i * 10,
      place: (x) => x / 10,
      y: (p) => 96_000 - p,
      left: 0,
      right: 1000,
    }),
    y = (i: number): number => 96_000 - run.mean[i]!;
  expect(grips(d, 200, y(20), s)).toBe(0);
  const line = grips(d, 600, y(60) + 3, s)!;
  expect([line, movesBy(d, line), movesBy(d, 0), movesBy({ ...d, locked: true }, 0)]).toEqual(['body', false, true, false]);
  expect(lineAt(d, s, 600, y(60) + 3, 6)).toBe(run.mean[60]);
  expect([lineAt(d, s, 600, y(60) + 9, 6), lineAt(d, s, 100, y(20), 6)]).toEqual([null, null]);
  const to: number[] = [],
    ink = partial<CanvasRenderingContext2D>({
      beginPath: () => {},
      stroke: () => {},
      arc: () => {},
      fill: () => {},
      moveTo: (x) => void to.push(x),
      lineTo: (x) => void to.push(x),
    });
  drawAnchored(ink, d, s, { color: '#ffffff', picked: false });
  expect([Math.min(...to), Math.max(...to)]).toEqual([200, 990]);
});
