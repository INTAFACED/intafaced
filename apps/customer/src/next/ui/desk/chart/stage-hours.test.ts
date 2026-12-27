// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Candle, Known, Live, Market, Plug, Quote } from '../../../plug.ts';
import type { Hands } from '../parts.ts';
import * as scale from './scale.ts';
import { type Moment, moment, piece, spacing, timeLabel } from './scale.ts';
import { DAY, HOUR, INTERVALS, type Interval, closes, lasts, opens, places, timeAt } from './steps.ts';
import { Stage, type Ears } from './stage.ts';

vi.mock('./scale.ts', async (load) => {
  const real = await load<typeof scale>();
  return { ...real, moment: vi.fn(real.moment) };
});

/** Berlin's clock, whatever machine this runs on: a worker can't change its own time zone. */
const berlin = (t: number): Date => {
  const summer = t >= Date.UTC(2026, 2, 29, 1) && t < Date.UTC(2026, 9, 25, 1);
  return new Date(t + (summer ? 2 : 1) * HOUR);
};
beforeEach(() => {
  for (const part of ['FullYear', 'Month', 'Date', 'Hours', 'Minutes'] as const)
    vi.spyOn(Date.prototype, `get${part}`).mockImplementation(function (this: Date) {
      return berlin(this.getTime())[`getUTC${part}`]();
    });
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
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const partial = <T>(some: Partial<T>): T => some as T;
const live = <T>(value: T): Live<T> => {
  const known: Known<T> = { is: 'known', value, at: 0 };
  return { read: () => known, watch: () => () => {} };
};
type Said = { text: string; x: number };
const W = 750,
  H = 500;
const sheet = (said: Said[]): HTMLCanvasElement => {
  const canvas = document.createElement('canvas');
  const ink: unknown = new Proxy(
    {},
    {
      get: (_, name) =>
        name === 'canvas'
          ? canvas
          : name === 'measureText'
            ? (text: string) => ({ width: text.length * 7 })
            : name === 'fillText'
              ? (text: string, x: number, y: number) => void (y === H - 12 && said.push({ text, x }))
              : () => ({ addColorStop: () => {} }),
      set: () => true,
    },
  );
  vi.spyOn(canvas, 'getContext').mockReturnValue(ink as CanvasRenderingContext2D);
  return canvas;
};
interface Inside {
  right: number;
  bar: number;
  barTo: number;
  follow: boolean;
  X: number;
  feed: { list: readonly Candle[] };
}
const chart = (candles: readonly Candle[], iv: Interval) => {
  const host = document.createElement('div'),
    said: Said[] = [];
  Object.defineProperties(host, { clientWidth: { value: W }, clientHeight: { value: H } });
  host.getBoundingClientRect = () => new DOMRect(0, 0, W, H);
  const stage = new Stage(
    host,
    [sheet(said), sheet([]), sheet([])],
    partial<Plug>({
      candles: () => Object.assign(live(candles), { older: () => Promise.resolve(false) }) as never,
      quote: () => live(partial<Quote>({ mark: '100', last: '100' })),
      book: () => live({ bids: [], asks: [] }) as never,
      positions: live([]),
      orders: live([]),
      fills: live([]),
    }),
    partial<Market>({ id: 'X-PERP', base: 'X', priceStep: () => '1', sizeStep: '1' }),
    { iv, style: 'candles', scale: 'linear', volume: false, mine: true, studies: [], vs: [] },
    partial<Ears>({ hands: partial<Hands>({ held: live(null) }), still: true }),
  );
  return { stage, said, inside: stage as unknown as Inside };
};
const candle = (t: number): Candle => ({ t, o: 100, h: 105, l: 95, c: 100, v: 1 });

/** The way before: every candle from the oldest one on, then those that have room. */
const walked = ({ right, bar, X, feed: { list } }: Inside, iv: Interval): Said[] => {
  const step = lasts(iv),
    space = spacing(bar / step, 76, step),
    from = Math.max(0, Math.floor(right - (X - 12) / bar) - 1),
    out: Said[] = [];
  let was: Moment | null = null,
    end = -2;
  for (let i = 0; i < Math.ceil(right) + 2; i++) {
    const m = moment(timeAt(list, i, iv), step >= DAY);
    const text = was && piece(m, space) !== piece(was, space) ? timeLabel(m, was, space) : null;
    was = m;
    if (text === null || i < from) continue;
    const x = X - (right - i) * bar,
      half = (text.length * 7) / 2;
    if (x + half > X) break;
    if (x - half < Math.max(8, end + 14)) continue;
    out.push({ text, x });
    end = x + half;
  }
  return out;
};

// Catches: a pulled chart whose hours stand under the wrong candle, so that somebody reads a trade an hour or a day off (#19712); no type knows a label.
it.each(INTERVALS.flatMap((iv) => ['2026-03-29', '2026-10-25', '2027-01-01'].map((day) => [iv, day] as const)))(
  'the hours under %s candles around %s are those of a walk through all of them',
  (iv, day) => {
    const middle = Date.parse(day);
    const raw: Candle[] = [];
    for (let t = opens(middle - 300 * lasts(iv), iv), i = 0; i < 600; i++, t = closes(t, iv))
      // A short hole, and one that is cut to forty places.
      if (!(i > 270 && i < 276) && !(i > 340 && i < 480)) raw.push(candle(t));
    const { stage, said, inside } = chart(places(raw, iv), iv);
    let drawn = 0;
    const look = (right: number, bar: number): void => {
      Object.assign(inside, { right, bar, barTo: bar, follow: false });
      said.length = 0;
      stage.redraw();
      stage.frame((now += 16));
      expect(said, `right ${right}, bar ${bar}`).toEqual(walked(inside, iv));
      drawn += said.length;
    };
    let now = 16;
    try {
      stage.frame(now);
      expect(said).toEqual(walked(inside, iv));
      const n = inside.feed.list.length;
      for (const bar of [8.25, 2, 0.6, 40]) {
        const wide = W / bar;
        // The first candle in sight, far back, pulled to and fro in small steps, thrown past what was seen, and into the hours to come.
        for (const right of [wide * 0.6, wide, wide + 7.3, wide + 3.1, n / 2, n / 2 + 11.7, n / 2 - 20.4, n - 1, n + 9.5, n / 2 + 4])
          look(right, bar);
      }
      expect(drawn).toBeGreaterThan(100);
    } finally {
      stage.end();
    }
  },
);

// Catches: every candle ever loaded is dated again for each new time and each older page, so a long chart stutters on a slow computer (#19712).
it('works out the dates of the candles in sight only', () => {
  const { stage, inside } = chart(
    Array.from({ length: 5000 }, (_, i) => candle(i * HOUR)),
    '1h',
  );
  try {
    vi.mocked(moment).mockClear();
    stage.frame(16);
    const seen = Math.ceil(W / inside.bar);
    expect(vi.mocked(moment).mock.calls.length).toBeGreaterThan(seen / 2);
    expect(vi.mocked(moment).mock.calls.length).toBeLessThan(seen * 1.5);
    // Pulled by three candles, it adds three and the one before them.
    vi.mocked(moment).mockClear();
    Object.assign(inside, { right: inside.right - 3, follow: false });
    stage.redraw();
    stage.frame(32);
    expect(vi.mocked(moment).mock.calls.length).toBeLessThan(6);
  } finally {
    stage.end();
  }
});
