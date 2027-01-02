/** Draws the lines of a study, over the candles and in a lane of its own. It comes with their arithmetic (`own-studies.ts`): before that there is nothing to draw. */
import type { Candle } from '../../../plug.ts';
import { plotInk as ink, thin } from '../look/chart.ts';
import { Ruler } from './scale.ts';
import { figure, type Line, type Reads, type Used } from './studies.ts';

export interface Worked {
  used: Used;
  lines: readonly Line[];
}
type Known = NonNullable<ReturnType<Reads['studyOf']>>;
/** How the chart lies. */
export interface Lying {
  /** The first and the last place on the screen, and the place at its right edge. */
  readonly from: number;
  readonly to: number;
  readonly right: number;
  /** Only what the newest candle moves: the chart draws that on the sheet of the last price, and everything before it stands still below. */
  readonly tip: boolean;
  readonly list: readonly Candle[];
  /** How wide a place is, and a candle in it. */
  readonly bar: number;
  readonly wide: number;
  x(place: number): number;
  crisp(v: number): number;
  ink(u: Used, k: number): string;
}
export interface LaneAt {
  readonly top: number;
  readonly bottom: number;
  /** How wide the whole chart is, where its candles end, where words may begin, and how thin a line can be. */
  readonly w: number;
  readonly X: number;
  readonly pad: number;
  readonly hair: number;
  readonly brief: boolean;
  clip(c: CanvasRenderingContext2D, top: number, bottom: number, draw: () => void): void;
}

export function drawTraces(c: CanvasRenderingContext2D, s: Known, w: Worked, at: Lying, y: (v: number) => number): void {
  s.traces.forEach((t, k) => {
    const line = w.lines[k] as Line,
      color = at.ink(w.used, k),
      by = t.ahead?.(w.used.p) ?? 0;
    // The last piece of a line begins at the candle before.
    const alone = t.as === 'bars' || t.as === 'dots',
      a = Math.max(0, at.from - by, at.tip ? line.length - (alone ? 1 : 2) : 0),
      b = Math.min(line.length - (at.tip ? 1 : 2), Math.ceil(at.right) - by);
    if (t.to !== undefined) {
      const other = w.lines[t.to] as Line,
        area = new Path2D();
      let first = -1,
        end = -1;
      for (let i = a; i <= b; i++)
        if (line[i] === line[i] && other[i] === other[i]) {
          if (first < 0) first = i;
          end = i;
          area.lineTo(at.x(i + by), y(line[i] as number));
        }
      for (let i = end; i >= first && first >= 0; i--) if (other[i] === other[i]) area.lineTo(at.x(i + by), y(other[i] as number));
      c.fillStyle = thin(color, 0.055);
      c.fill(area);
    }
    if (t.as === 'bars') {
      const zero = y(0),
        width = at.wide;
      for (let i = a; i <= b; i++) {
        const v = line[i] as number;
        if (v !== v) continue;
        c.fillStyle = (v >= 0 ? ink.rise : ink.fall) + (Math.abs(v) >= Math.abs(line[i - 1] ?? 0) ? '88' : '48');
        const top = at.crisp(y(v));
        c.fillRect(at.crisp(at.x(i) - width / 2), Math.min(top, zero), width, Math.max(1, Math.abs(top - zero)));
      }
      return;
    }
    if (t.as === 'dots') {
      c.fillStyle = color;
      for (let i = a; i <= b; i++)
        if (line[i] === line[i]) {
          c.beginPath();
          c.arc(at.x(i), y(line[i] as number), Math.min(1.7, at.bar * 0.22), 0, 7);
          c.fill();
        }
      return;
    }
    const paths = [new Path2D(), new Path2D()];
    let was = -1;
    for (let i = a; i <= b; i++) {
      const v = line[i] as number;
      if (v !== v) {
        was = -1;
        continue;
      }
      const side = t.as === 'flip' ? ((at.list[i]?.c ?? 0) >= v ? 0 : 1) : 0,
        x = at.x(i + by),
        yy = y(v),
        p = paths[side] as Path2D;
      if (was === side) p.lineTo(x, yy);
      else p.moveTo(x, yy);
      was = side;
    }
    c.lineJoin = 'round';
    c.lineWidth = 1.25;
    c.strokeStyle = t.as === 'flip' ? ink.up : color;
    c.stroke(paths[0] as Path2D);
    if (t.as === 'flip') {
      c.strokeStyle = ink.down;
      c.stroke(paths[1] as Path2D);
    }
    c.lineWidth = 1;
  });
}
/** From where to where a lane reaches. Null: nothing stands in it. */
export function spanOf(s: Known, w: Worked, at: Pick<Lying, 'from' | 'to'>): readonly [number, number] | null {
  let lo = Number.POSITIVE_INFINITY,
    hi = Number.NEGATIVE_INFINITY;
  for (const line of w.lines)
    for (let i = at.from; i <= at.to; i++) {
      const v = line[i];
      if (v === undefined || v !== v) continue;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
  if (s.range) [lo, hi] = s.range as [number, number];
  else if (s.traces.some((t) => t.as === 'bars')) {
    lo = Math.min(lo, 0);
    hi = Math.max(hi, 0);
  }
  return !(hi >= lo) ? null : [lo, hi === lo ? lo + 1 : hi];
}
export function drawLane(
  c: CanvasRenderingContext2D,
  s: Known,
  w: Worked,
  at: Lying,
  on: LaneAt,
  [lo, hi]: readonly [number, number],
): void {
  const r = new Ruler('linear', { lo, hi }, on.top + (on.brief ? 11 : 24), on.bottom - 8),
    y = (v: number) => r.y(v);
  if (at.tip) return on.clip(c, on.top + 5, on.bottom, () => drawTraces(c, s, w, at, y));
  c.font = ink.axis;
  c.textAlign = 'right';
  for (const m of s.marks ?? []) {
    if (m < lo || m > hi) continue;
    c.fillStyle = ink.hair;
    c.fillRect(on.pad, at.crisp(y(m)), on.X - on.pad, on.hair);
    c.fillStyle = thin(ink.dim, 0.8);
    c.fillText(String(m).replace('-', '−'), on.w - 15, y(m) + 0.5);
  }
  if (!s.marks)
    for (const m of [hi, lo]) {
      c.fillStyle = thin(ink.dim, 0.8);
      c.fillText(figure(s, m), on.w - 15, y(m) + 0.5);
    }
  on.clip(c, on.top + 5, on.bottom, () => drawTraces(c, s, w, at, y));
}
