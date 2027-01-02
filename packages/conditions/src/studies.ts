/**
 * The studies: what each one works out from the candles, and what a person can set. Every line has the length of the candles and is
 * NaN where there isn't enough before it yet, so that nothing is drawn that isn't known. The formulas are the ones their authors
 * published.
 */
import { ANCHORED_VWAP } from './anchored.js';

export * from './anchored.js';

/** One candle as numbers. A chart draws them, and nothing here is money. */
export interface Candle {
  readonly t: number;
  readonly o: number;
  readonly h: number;
  readonly l: number;
  readonly c: number;
  readonly v: number;
}

export type Line = Float64Array;
export interface Input {
  name: string;
  first: number;
  min: number;
  max: number;
  step?: number;
  /** A moment in time, chosen on the chart, and no number that somebody types. */
  moment?: true;
}
export interface Trace {
  name: string;
  ink: Ink;
  /** `line` when absent. `bars` stand on zero, `dots` are single points, `flip` changes colour with its side of the price. */
  as?: 'line' | 'bars' | 'dots' | 'flip';
  /** Fills the space down to the trace with this number. */
  to?: number;
  /** So many candles to the right. */
  ahead?: (p: readonly number[]) => number;
}
export interface Study {
  id: string;
  name: string;
  /** In the corner of the chart: "RSI 14". */
  short: string;
  /** What people type when they look for it. */
  also?: string;
  on: 'price' | 'lane';
  inputs: readonly Input[];
  traces: readonly Trace[];
  /** Fixed heights a lane shows, and the range it keeps. */
  marks?: readonly number[];
  range?: readonly [number, number];
  /** In dollars or coins, not in a price or a share. */
  big?: true;
  run(c: Columns, p: readonly number[]): Line[];
}
/** The candles as columns: quicker to walk through, and holes are left out before they get here. */
export interface Columns {
  n: number;
  t: Line;
  o: Line;
  h: Line;
  l: Line;
  c: Line;
  v: Line;
}
export function columns(list: readonly Candle[]): Columns {
  const n = list.length,
    make = () => new Float64Array(n);
  const out: Columns = { n, t: make(), o: make(), h: make(), l: make(), c: make(), v: make() };
  let i = 0;
  for (const b of list) {
    out.t[i] = b.t;
    out.o[i] = b.o;
    out.h[i] = b.h;
    out.l[i] = b.l;
    out.c[i] = b.c;
    out.v[i] = b.v;
    i += 1;
  }
  return out;
}

// ---------------------------------------------------------------- the arithmetic

const NONE = Number.NaN;
const blank = (n: number): Line => new Float64Array(n).fill(NONE);
const at = (x: Line, i: number): number => x[i] ?? NONE;
/** What the person set, in the order the study names its numbers. */
const arg = (set: readonly number[], i: number): number => set[i] ?? NONE;
function each(n: number, f: (i: number) => number): Line {
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) out[i] = f(i);
  return out;
}

/** The plain average of the last `len`. A gap in front is stepped over. */
export function sma(x: Line, len: number): Line {
  const n = x.length,
    out = blank(n);
  let sum = 0,
    have = 0;
  for (let i = 0; i < n; i++) {
    const v = at(x, i);
    if (v !== v) {
      sum = 0;
      have = 0;
      continue;
    }
    sum += v;
    if (++have > len) {
      sum -= at(x, i - len);
      have = len;
    }
    if (have === len) out[i] = sum / len;
  }
  return out;
}
/** Exponential, with weight `k`, begun with the plain average of the first `len`. */
function smooth(x: Line, len: number, k: number): Line {
  const n = x.length,
    out = blank(n);
  let sum = 0,
    have = 0,
    e = NONE;
  for (let i = 0; i < n; i++) {
    const v = at(x, i);
    if (v !== v) continue;
    if (have < len) {
      sum += v;
      if (++have === len) e = sum / len;
    } else e += (v - e) * k;
    out[i] = e;
  }
  return out;
}
export const ema = (x: Line, len: number): Line => smooth(x, len, 2 / (len + 1));
/** Wilder's own smoothing, for RSI, ATR and ADX. */
export const wilder = (x: Line, len: number): Line => smooth(x, len, 1 / len);
export function wma(x: Line, len: number): Line {
  const n = x.length,
    out = blank(n),
    whole = (len * (len + 1)) / 2;
  for (let i = len - 1; i < n; i++) {
    let sum = 0;
    for (let k = 0; k < len; k++) sum += at(x, i - k) * (len - k);
    out[i] = sum / whole;
  }
  return out;
}
export function hma(x: Line, len: number): Line {
  const half = wma(x, Math.max(1, Math.floor(len / 2))),
    full = wma(x, len);
  return wma(
    each(x.length, (i) => 2 * at(half, i) - at(full, i)),
    Math.max(1, Math.round(Math.sqrt(len))),
  );
}
/** How far the last `len` lie from their average. */
export function deviation(x: Line, len: number): Line {
  const mean = sma(x, len);
  return each(x.length, (i) => {
    const m = at(mean, i);
    if (m !== m) return NONE;
    let sum = 0;
    for (let k = 0; k < len; k++) sum += (at(x, i - k) - m) ** 2;
    return Math.sqrt(sum / len);
  });
}
/** The highest and the lowest of the last `len`. */
export const highest = (x: Line, len: number): Line => extreme(x, len, 1);
export const lowest = (x: Line, len: number): Line => extreme(x, len, -1);
function extreme(x: Line, len: number, sign: 1 | -1): Line {
  const n = x.length,
    out = blank(n),
    line: number[] = [];
  let head = 0,
    begun = 0;
  for (let i = 0; i < n; i++) {
    const v = at(x, i);
    if (v !== v) {
      line.length = 0;
      head = 0;
      begun = i + 1;
      continue;
    }
    while (line.length > head && at(x, line[line.length - 1] ?? NONE) * sign <= v * sign) line.pop();
    line.push(i);
    if ((line[head] ?? NONE) <= i - len) head++;
    if (i - begun >= len - 1) out[i] = at(x, line[head] ?? NONE);
  }
  return out;
}
const hlc3 = (c: Columns): Line => each(c.n, (i) => (at(c.h, i) + at(c.l, i) + at(c.c, i)) / 3);
export const trueRange = (c: Columns): Line =>
  each(c.n, (i) => (i ? Math.max(at(c.h, i), at(c.c, i - 1)) - Math.min(at(c.l, i), at(c.c, i - 1)) : at(c.h, i) - at(c.l, i)));
export const atr = (c: Columns, len: number): Line => wilder(trueRange(c), len);
export function rsi(x: Line, len: number): Line {
  const move = each(x.length, (i) => (i ? at(x, i) - at(x, i - 1) : NONE));
  const up = wilder(
      move.map((v) => (v !== v ? v : Math.max(v, 0))),
      len,
    ),
    down = wilder(
      move.map((v) => (v !== v ? v : Math.max(-v, 0))),
      len,
    );
  return each(x.length, (i) => {
    const u = at(up, i),
      d = at(down, i);
    return d === 0 ? (u === 0 ? 50 : 100) : 100 - 100 / (1 + u / d);
  });
}
/** Where `x` stands between its own lowest and highest, 0 to 100. */
function within(x: Line, hi: Line, lo: Line): Line {
  return each(x.length, (i) => (at(hi, i) === at(lo, i) ? 50 : (100 * (at(x, i) - at(lo, i))) / (at(hi, i) - at(lo, i))));
}
export function supertrend(c: Columns, len: number, far: number): Line {
  const a = atr(c, len),
    out = blank(c.n);
  let hi = NONE,
    lo = NONE,
    up = true;
  for (let i = 0; i < c.n; i++) {
    const r = at(a, i);
    if (r !== r) continue;
    const mid = (at(c.h, i) + at(c.l, i)) / 2,
      before = i ? at(c.c, i - 1) : NONE;
    const h = mid + far * r,
      l = mid - far * r;
    hi = hi !== hi || h < hi || before > hi ? h : hi;
    lo = lo !== lo || l > lo || before < lo ? l : lo;
    if (up && at(c.c, i) < lo) up = false;
    else if (!up && at(c.c, i) > hi) up = true;
    out[i] = up ? lo : hi;
  }
  return out;
}
/** Wilder's parabolic stop and reverse. */
export function sar(c: Columns, step: number, most: number): Line {
  const out = blank(c.n);
  if (c.n < 2) return out;
  let up = at(c.c, 1) >= at(c.c, 0),
    k = step;
  let far = up ? Math.max(at(c.h, 0), at(c.h, 1)) : Math.min(at(c.l, 0), at(c.l, 1));
  let s = up ? Math.min(at(c.l, 0), at(c.l, 1)) : Math.max(at(c.h, 0), at(c.h, 1));
  out[1] = s;
  for (let i = 2; i < c.n; i++) {
    s += k * (far - s);
    s = up ? Math.min(s, at(c.l, i - 1), at(c.l, i - 2)) : Math.max(s, at(c.h, i - 1), at(c.h, i - 2));
    if (up ? at(c.l, i) < s : at(c.h, i) > s) {
      up = !up;
      s = far;
      far = up ? at(c.h, i) : at(c.l, i);
      k = step;
    } else if (up ? at(c.h, i) > far : at(c.l, i) < far) {
      far = up ? at(c.h, i) : at(c.l, i);
      k = Math.min(most, k + step);
    }
    out[i] = s;
  }
  return out;
}
const DAY = 86_400_000;
/** The average price paid since the day, week or month began (UTC), by volume. */
export function vwap(c: Columns, days: number): Line {
  const p = hlc3(c);
  let sum = 0,
    vol = 0,
    since = NONE;
  return each(c.n, (i) => {
    const now = days === 30 ? new Date(at(c.t, i)).getUTCMonth() : Math.floor((at(c.t, i) / DAY - (days === 7 ? 4 : 0)) / days);
    if (now !== since) {
      since = now;
      sum = 0;
      vol = 0;
    }
    sum += at(p, i) * at(c.v, i);
    vol += at(c.v, i);
    return vol ? sum / vol : at(p, i);
  });
}
export function adx(c: Columns, len: number): [Line, Line, Line] {
  const up = blank(c.n),
    down = blank(c.n),
    tr = trueRange(c);
  tr[0] = NONE;
  for (let i = 1; i < c.n; i++) {
    const u = at(c.h, i) - at(c.h, i - 1),
      d = at(c.l, i - 1) - at(c.l, i);
    up[i] = u > d && u > 0 ? u : 0;
    down[i] = d > u && d > 0 ? d : 0;
  }
  const a = wilder(tr, len),
    plus = wilder(up, len),
    minus = wilder(down, len);
  const p = each(c.n, (i) => (100 * at(plus, i)) / at(a, i)),
    m = each(c.n, (i) => (100 * at(minus, i)) / at(a, i));
  return [
    wilder(
      each(c.n, (i) => (at(p, i) + at(m, i) === 0 ? 0 : (100 * Math.abs(at(p, i) - at(m, i))) / (at(p, i) + at(m, i)))),
      len,
    ),
    p,
    m,
  ];
}
export function cci(c: Columns, len: number): Line {
  const p = hlc3(c),
    mean = sma(p, len);
  return each(c.n, (i) => {
    const m = at(mean, i);
    if (m !== m) return NONE;
    let far = 0;
    for (let k = 0; k < len; k++) far += Math.abs(at(p, i - k) - m);
    return far ? (at(p, i) - m) / (0.015 * (far / len)) : 0;
  });
}
export function mfi(c: Columns, len: number): Line {
  const p = hlc3(c),
    out = blank(c.n);
  const flow = (i: number) => (i < 1 ? 0 : Math.sign(at(p, i) - at(p, i - 1)) * at(p, i) * at(c.v, i));
  let up = 0,
    down = 0;
  for (let i = 1; i < c.n; i++) {
    const f = flow(i);
    if (f > 0) up += f;
    else down -= f;
    if (i > len) {
      const gone = flow(i - len);
      if (gone > 0) up -= gone;
      else down += gone;
    }
    if (i >= len) out[i] = up + down <= 0 ? 50 : (100 * Math.max(0, up)) / (Math.max(0, up) + Math.max(0, down));
  }
  return out;
}

// ---------------------------------------------------------------- the list

const len = (first: number, name = 'Length'): Input => ({ name, first, min: 1, max: 1000 });
const width = (first: number, name = 'Width'): Input => ({ name, first, min: 0.1, max: 20, step: 0.1 });
/** Names from `look/chart.ts`: the arithmetic knows no colour. */
export type Ink = 'sand' | 'sky' | 'lilac' | 'sea' | 'rose' | 'pale';
const SAND: Ink = 'sand',
  SKY: Ink = 'sky',
  LILAC: Ink = 'lilac',
  SEA: Ink = 'sea',
  ROSE: Ink = 'rose',
  PALE: Ink = 'pale';
export const INKS: readonly Ink[] = [SAND, SKY, LILAC, SEA, ROSE, PALE];

export const STUDIES: readonly Study[] = [
  {
    id: 'sma',
    name: 'Moving average',
    short: 'MA',
    also: 'sma simple',
    on: 'price',
    inputs: [len(20)],
    traces: [{ name: 'MA', ink: SAND }],
    run: (c, p) => [sma(c.c, arg(p, 0))],
  },
  {
    id: 'ema',
    name: 'Exponential average',
    short: 'EMA',
    also: 'moving',
    on: 'price',
    inputs: [len(21)],
    traces: [{ name: 'EMA', ink: SKY }],
    run: (c, p) => [ema(c.c, arg(p, 0))],
  },
  {
    id: 'wma',
    name: 'Weighted average',
    short: 'WMA',
    also: 'moving',
    on: 'price',
    inputs: [len(20)],
    traces: [{ name: 'WMA', ink: SEA }],
    run: (c, p) => [wma(c.c, arg(p, 0))],
  },
  {
    id: 'hma',
    name: 'Hull average',
    short: 'HMA',
    also: 'moving',
    on: 'price',
    inputs: [len(9)],
    traces: [{ name: 'HMA', ink: ROSE }],
    run: (c, p) => [hma(c.c, arg(p, 0))],
  },
  {
    id: 'vwap',
    name: 'VWAP',
    short: 'VWAP',
    also: 'volume weighted average price',
    on: 'price',
    inputs: [{ name: 'Days', first: 1, min: 1, max: 30 }],
    traces: [{ name: 'VWAP', ink: LILAC }],
    run: (c, p) => [vwap(c, arg(p, 0))],
  },
  {
    id: 'bb',
    name: 'Bollinger bands',
    short: 'BB',
    on: 'price',
    inputs: [len(20), width(2)],
    traces: [
      { name: 'Upper', ink: SKY, to: 2 },
      { name: 'Middle', ink: SAND },
      { name: 'Lower', ink: SKY },
    ],
    run: (c, p) => {
      const mid = sma(c.c, arg(p, 0)),
        far = deviation(c.c, arg(p, 0));
      return [each(c.n, (i) => at(mid, i) + arg(p, 1) * at(far, i)), mid, each(c.n, (i) => at(mid, i) - arg(p, 1) * at(far, i))];
    },
  },
  {
    id: 'kc',
    name: 'Keltner channel',
    short: 'KC',
    on: 'price',
    inputs: [len(20), width(2), len(10, 'ATR length')],
    traces: [
      { name: 'Upper', ink: SEA, to: 2 },
      { name: 'Middle', ink: SAND },
      { name: 'Lower', ink: SEA },
    ],
    run: (c, p) => {
      const mid = ema(c.c, arg(p, 0)),
        far = atr(c, arg(p, 2));
      return [each(c.n, (i) => at(mid, i) + arg(p, 1) * at(far, i)), mid, each(c.n, (i) => at(mid, i) - arg(p, 1) * at(far, i))];
    },
  },
  {
    id: 'dc',
    name: 'Donchian channel',
    short: 'DC',
    also: 'breakout turtle',
    on: 'price',
    inputs: [len(20)],
    traces: [
      { name: 'Upper', ink: SKY, to: 2 },
      { name: 'Middle', ink: SAND },
      { name: 'Lower', ink: SKY },
    ],
    run: (c, p) => {
      const hi = highest(c.h, arg(p, 0)),
        lo = lowest(c.l, arg(p, 0));
      return [hi, each(c.n, (i) => (at(hi, i) + at(lo, i)) / 2), lo];
    },
  },
  {
    id: 'st',
    name: 'Supertrend',
    short: 'ST',
    on: 'price',
    inputs: [len(10), width(3)],
    traces: [{ name: 'Supertrend', ink: PALE, as: 'flip' }],
    run: (c, p) => [supertrend(c, arg(p, 0), arg(p, 1))],
  },
  {
    id: 'sar',
    name: 'Parabolic SAR',
    short: 'SAR',
    also: 'stop and reverse',
    on: 'price',
    inputs: [
      { name: 'Step', first: 0.02, min: 0.001, max: 0.5, step: 0.01 },
      { name: 'Most', first: 0.2, min: 0.01, max: 1, step: 0.05 },
    ],
    traces: [{ name: 'SAR', ink: PALE, as: 'dots' }],
    run: (c, p) => [sar(c, arg(p, 0), arg(p, 1))],
  },
  {
    id: 'ichi',
    name: 'Ichimoku cloud',
    short: 'Ichimoku',
    on: 'price',
    inputs: [len(9, 'Turning'), len(26, 'Base'), len(52, 'Slow')],
    traces: [
      { name: 'Turning', ink: SKY },
      { name: 'Base', ink: ROSE },
      { name: 'Cloud A', ink: SEA, to: 3, ahead: (p) => arg(p, 1) - 1 },
      { name: 'Cloud B', ink: SAND, ahead: (p) => arg(p, 1) - 1 },
      { name: 'Lagging', ink: PALE, ahead: (p) => 1 - arg(p, 1) },
    ],
    run: (c, p) => {
      const mid = (n: number) => {
        const hi = highest(c.h, n),
          lo = lowest(c.l, n);
        return each(c.n, (i) => (at(hi, i) + at(lo, i)) / 2);
      };
      const turning = mid(arg(p, 0)),
        base = mid(arg(p, 1));
      return [turning, base, each(c.n, (i) => (at(turning, i) + at(base, i)) / 2), mid(arg(p, 2)), c.c];
    },
  },
  {
    id: 'rsi',
    name: 'Relative strength',
    short: 'RSI',
    on: 'lane',
    inputs: [len(14)],
    traces: [{ name: 'RSI', ink: LILAC }],
    marks: [30, 70],
    range: [0, 100],
    run: (c, p) => [rsi(c.c, arg(p, 0))],
  },
  {
    id: 'macd',
    name: 'MACD',
    short: 'MACD',
    also: 'convergence divergence',
    on: 'lane',
    inputs: [len(12, 'Fast'), len(26, 'Slow'), len(9, 'Signal')],
    traces: [
      { name: 'Gap', ink: PALE, as: 'bars' },
      { name: 'MACD', ink: SKY },
      { name: 'Signal', ink: SAND },
    ],
    marks: [0],
    run: (c, p) => {
      const fast = ema(c.c, arg(p, 0)),
        slow = ema(c.c, arg(p, 1)),
        line = each(c.n, (i) => at(fast, i) - at(slow, i)),
        signal = ema(line, arg(p, 2));
      return [each(c.n, (i) => at(line, i) - at(signal, i)), line, signal];
    },
  },
  {
    id: 'stoch',
    name: 'Stochastic',
    short: 'Stoch',
    on: 'lane',
    inputs: [len(14), len(3, 'Smooth'), len(3, 'Signal')],
    traces: [
      { name: '%K', ink: SKY },
      { name: '%D', ink: SAND },
    ],
    marks: [20, 80],
    range: [0, 100],
    run: (c, p) => {
      const k = sma(within(c.c, highest(c.h, arg(p, 0)), lowest(c.l, arg(p, 0))), arg(p, 1));
      return [k, sma(k, arg(p, 2))];
    },
  },
  {
    id: 'srsi',
    name: 'Stochastic RSI',
    short: 'StochRSI',
    on: 'lane',
    inputs: [len(14, 'RSI length'), len(14, 'Length'), len(3, 'Smooth'), len(3, 'Signal')],
    traces: [
      { name: '%K', ink: SKY },
      { name: '%D', ink: SAND },
    ],
    marks: [20, 80],
    range: [0, 100],
    run: (c, p) => {
      const r = rsi(c.c, arg(p, 0)),
        k = sma(within(r, highest(r, arg(p, 1)), lowest(r, arg(p, 1))), arg(p, 2));
      return [k, sma(k, arg(p, 3))];
    },
  },
  {
    id: 'atr',
    name: 'Average true range',
    short: 'ATR',
    also: 'volatility',
    on: 'lane',
    inputs: [len(14)],
    traces: [{ name: 'ATR', ink: ROSE }],
    run: (c, p) => [atr(c, arg(p, 0))],
  },
  {
    id: 'adx',
    name: 'Trend strength',
    short: 'ADX',
    also: 'adx dmi directional',
    on: 'lane',
    inputs: [len(14)],
    traces: [
      { name: 'ADX', ink: PALE },
      { name: '+DI', ink: SEA },
      { name: '−DI', ink: ROSE },
    ],
    marks: [25],
    run: (c, p) => adx(c, arg(p, 0)),
  },
  {
    id: 'cci',
    name: 'Commodity channel',
    short: 'CCI',
    on: 'lane',
    inputs: [len(20)],
    traces: [{ name: 'CCI', ink: SEA }],
    marks: [-100, 100],
    run: (c, p) => [cci(c, arg(p, 0))],
  },
  {
    id: 'mfi',
    name: 'Money flow',
    short: 'MFI',
    on: 'lane',
    inputs: [len(14)],
    traces: [{ name: 'MFI', ink: SEA }],
    marks: [20, 80],
    range: [0, 100],
    run: (c, p) => [mfi(c, arg(p, 0))],
  },
  {
    id: 'wr',
    name: 'Williams %R',
    short: '%R',
    on: 'lane',
    inputs: [len(14)],
    traces: [{ name: '%R', ink: LILAC }],
    marks: [-80, -20],
    range: [-100, 0],
    run: (c, p) => [within(c.c, highest(c.h, arg(p, 0)), lowest(c.l, arg(p, 0))).map((v) => v - 100)],
  },
  {
    id: 'roc',
    name: 'Rate of change',
    short: 'ROC',
    also: 'momentum',
    on: 'lane',
    inputs: [len(9)],
    traces: [{ name: 'ROC', ink: SKY }],
    marks: [0],
    run: (c, p) => [each(c.n, (i) => (i < arg(p, 0) ? NONE : 100 * (at(c.c, i) / at(c.c, i - arg(p, 0)) - 1)))],
  },
  {
    id: 'obv',
    name: 'On-balance volume',
    short: 'OBV',
    on: 'lane',
    inputs: [],
    traces: [{ name: 'OBV', ink: SAND }],
    big: true,
    run: (c) => {
      let sum = 0;
      return [each(c.n, (i) => (i ? (sum += Math.sign(at(c.c, i) - at(c.c, i - 1)) * at(c.v, i)) : 0))];
    },
  },
];
export const studyOf = (id: string): Study | undefined => (id === ANCHORED_VWAP.id ? ANCHORED_VWAP : STUDIES.find((s) => s.id === id));

/** One study on one chart, as the person set it. */
export interface Used {
  key: string;
  id: string;
  p: readonly number[];
  ink?: Ink;
  hidden?: boolean;
}
/** What somebody typed for an input, kept inside what the study can work with. Null when it isn't a number. */
export function fit(input: Input, text: string): number | null {
  const v = Number(text.trim().replace(',', '.'));
  if (!text.trim() || !Number.isFinite(v)) return null;
  const inside = Math.min(input.max, Math.max(input.min, v));
  return input.step ? inside : Math.round(inside);
}
export const nameOf = (u: Used): string => {
  const s = studyOf(u.id);
  return s ? [s.short, ...(s.inputs.length ? [u.p.join(' ')] : [])].join(' ') : u.id;
};
/** Some studies add up everything since the first candle a chart happens to hold, so two charts say two numbers and an alert can't match both. */
export const DEPENDS_ON_START: ReadonlySet<string> = new Set(['obv']);
