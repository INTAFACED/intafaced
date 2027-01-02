/** What a study is, and what a chart needs to hold one before it can work one out. The arithmetic is in `studies.ts`. */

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

/** Names from `look/chart.ts`: the arithmetic knows no colour. */
export type Ink = 'sand' | 'sky' | 'lilac' | 'sea' | 'rose' | 'pale';
export const SAND: Ink = 'sand',
  SKY: Ink = 'sky',
  LILAC: Ink = 'lilac',
  SEA: Ink = 'sea',
  ROSE: Ink = 'rose',
  PALE: Ink = 'pale';
export const INKS: readonly Ink[] = [SAND, SKY, LILAC, SEA, ROSE, PALE];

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

/** Some studies add up everything since the first candle a chart happens to hold, so two charts say two numbers and an alert can't match both. */
export const DEPENDS_ON_START: ReadonlySet<string> = new Set(['obv']);
