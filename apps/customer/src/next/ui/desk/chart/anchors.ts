/**
 * VWAP from a candle somebody picked. The start is kept with the drawings of the market, so it stands on every chart of it, moves under the hand and can be
 * undone. The sum is the one an alert uses (`anchored`). Where the chart's own candles don't reach back to the start, the finest coarser ones that do count
 * what was before, and the chart says which.
 */
import { anchored, type Anchored, type Before, startOf } from '@intafaced/conditions/anchored';
import type { Candle, MarketId, Plug, Time } from '../../../plug.ts';
import { thin } from '../look/chart.ts';
import { type Drawing, type Paper, toolFor } from './drawings.ts';
import { type Fine, FineCandles, stepsAbove } from './profile.ts';
import { type Interval, isHole, lasts, opens } from './steps.ts';
import { type Columns, columns, type Line } from './studies.ts';

export interface Run {
  /** The places of the chart where it begins and where it ends. */
  readonly start: number;
  readonly end: number;
  readonly mean: Line;
  readonly deviation: Line;
  /** The coarser candles that count what the chart's own don't reach. */
  readonly before: Fine | null;
}
/** `coming`: older candles are on their way. `short`: nobody has candles from so long ago. */
export type Ran = Run | 'coming' | 'short';
interface Here {
  readonly list: readonly Candle[];
  readonly iv: Interval;
  /** Counts the changes to anything but the last candle. */
  readonly whole: number;
  /** Nothing after this is shown: a trade or a past day is played back. */
  readonly until: Time;
}
/** So many of its own candles a chart fetches for it. Beyond that coarser ones say the same at a fraction of the reading. */
const OWN = 2_400;
export const MOST_BANDS = 3;

export class Anchors {
  private readonly coarse: FineCandles;
  private kept: { key: string; c: Columns; places: readonly number[] } | null = null;
  private runs = new Map<string, { key: string; is: Ran }>();
  constructor(plug: Pick<Plug, 'candles'>, market: MarketId, tell: () => void) {
    this.coarse = new FineCandles(plug, market, tell);
  }
  end(): void {
    this.coarse.end();
    this.runs.clear();
    this.kept = null;
  }
  /** Whether the chart should fetch older candles of its own for one of these. */
  wants(all: readonly Drawing[], { list, iv }: Pick<Here, 'list' | 'iv'>): boolean {
    const [first, last] = [list[0], list.at(-1)];
    return (
      !!first &&
      !!last &&
      all.some((d) => {
        const from = toolFor(d).counts?.(d.at)?.[0];
        return from !== undefined && opens(from, iv) < first.t && (last.t - from) / lasts(iv) <= OWN;
      })
    );
  }
  of(d: Drawing, here: Here): Ran {
    const { list, iv, whole, until } = here,
      last = list.at(-1),
      from = d.at[0]?.t;
    if (!last || from === undefined) return 'coming';
    const start = opens(from, iv),
      reaches = (list[0] as Candle).t <= start,
      step = reaches ? null : stepsAbove(iv).find((s) => (last.t - from) / lasts(s) <= OWN),
      older = step ? this.coarse.exactly(step, from) : null,
      key = [start, whole, last.t, last.c, last.v, until, step, older?.length, older?.[0]?.t].join(),
      was = this.runs.get(d.id);
    if (was?.key === key) return was.is;
    const is = reaches ? this.run(here, start, null, null) : step ? this.joined(here, from, step, older ?? []) : 'short';
    if (this.runs.size > 200) this.runs.clear();
    this.runs.set(d.id, { key, is });
    return is;
  }
  private joined(here: Here, from: Time, step: Fine, older: readonly Candle[]): Ran {
    const first = older[0];
    if (!first) return 'coming';
    if (first.t > from) return this.coarse.ends(step) ? 'short' : 'coming';
    // The coarse ones go up to where the first whole one of them begins on the chart, and no candle counts in both.
    const edge = Math.ceil((here.list[0] as Candle).t / lasts(step)) * lasts(step),
      c = columns(older.filter((x) => x.t < edge && !isHole(x)));
    return this.run(here, edge, anchored(c, startOf(c, from)).after, step);
  }
  private run(here: Here, from: Time, sum: Before | null, before: Fine | null): Ran {
    const { c, places } = this.columns(here),
      at = sum ? c.t.findIndex((t) => t >= from) : startOf(c, from),
      n = here.list.length;
    if (at < 0) return 'short';
    const its: Anchored = anchored(c, at, sum ?? undefined),
      mean = new Float64Array(n).fill(Number.NaN),
      deviation = new Float64Array(n).fill(Number.NaN);
    let end = -1;
    places.forEach((place, i) => {
      if ((c.t[i] as number) > here.until) return;
      end = place;
      mean[place] = its.mean[i] as number;
      deviation[place] = its.deviation[i] as number;
    });
    return { start: places[at] as number, end, mean, deviation, before };
  }
  /** Without the holes, and where each candle stands on the chart. */
  private columns({ list, whole }: Here): { c: Columns; places: readonly number[] } {
    const last = list.at(-1) as Candle,
      key = [whole, list.length, last.t, last.h, last.l, last.c, last.v].join();
    if (this.kept?.key !== key) {
      const places = list.flatMap((c, i) => (isHole(c) ? [] : [i]));
      this.kept = { key, places, c: columns(places.map((i) => list[i] as Candle)) };
    }
    return this.kept;
  }
}

/** The average, and as many bands on each side as somebody wants: so many standard deviations from it. */
const offsets = (d: Drawing): readonly number[] => {
  const bands = Math.max(0, Math.min(MOST_BANDS, Math.floor(d.bands ?? 0)));
  return [0, ...Array.from({ length: bands }, (_, i) => [i + 1, -i - 1]).flat()];
};
const valueOf = ({ mean, deviation }: Run, far: number, i: number): number =>
  (mean[i] ?? Number.NaN) + (far ? far * (deviation[i] ?? Number.NaN) : 0);
/** What it says at a place, from the average outwards. */
export const valuesAt = (d: Drawing, run: Run, place: number): readonly number[] => offsets(d).map((far) => valueOf(run, far, place));
/** The line of it that runs by there, and its price at that place. */
export function lineAt(d: Drawing, s: Paper, px: number, py: number, near: number): number | null {
  const run = s.vwap(d);
  if (!run) return null;
  const place = s.place(px),
    i = Math.floor(place),
    share = place - i;
  let [best, far]: [number | null, number] = [null, near];
  for (const k of offsets(d)) {
    const [a, b] = [valueOf(run, k, i), valueOf(run, k, i + 1)],
      v = a !== a || i < run.start ? (share > 0.5 ? b : Number.NaN) : b !== b ? (share <= 0.5 ? a : Number.NaN) : a + (b - a) * share,
      off = Math.abs(s.y(v) - py);
    // Pointed at between two candles: the value of the nearer one, as the legend says it.
    if (off < far) [best, far] = [share > 0.5 ? (b === b ? b : a) : a === a ? a : b, off];
  }
  return best;
}
export function drawAnchored(
  c: CanvasRenderingContext2D,
  d: Drawing,
  s: Paper,
  { color, picked }: { color: string; picked: boolean },
): void {
  const run = s.vwap(d);
  if (!run) return;
  const from = Math.max(run.start, Math.floor(s.place(s.left)) - 1),
    to = Math.min(run.end, Math.ceil(s.place(s.right)) + 1);
  c.lineJoin = 'round';
  for (const far of offsets(d)) {
    c.beginPath();
    let on = false;
    for (let i = from; i <= to; i++) {
      const v = valueOf(run, far, i);
      if (v !== v) {
        on = false;
        continue;
      }
      if (on) c.lineTo(s.at(i), s.y(v));
      else c.moveTo(s.at(i), s.y(v));
      on = true;
    }
    c.lineWidth = far ? 1 : picked ? 1.8 : 1.4;
    c.strokeStyle = far ? thin(color, 0.62 - 0.12 * Math.abs(far)) : color;
    c.stroke();
  }
  // Where it begins, also when nobody holds it: it can be taken there.
  if (run.before || run.start < from) return;
  c.beginPath();
  c.arc(s.at(run.start), s.y(run.mean[run.start] as number), 2.5, 0, 7);
  c.fillStyle = color;
  c.fill();
}
