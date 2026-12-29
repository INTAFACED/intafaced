/**
 * How a small chart is drawn, in the screen's own dots. Everything stands on whole dots, so a hair is one dot wide and no edge is grey. Two forms: where
 * there is room, small candles with what was traded under them; in a row of a list, the close as a line on the band the price moved in. Both show the
 * price a day ago as a dotted line, so above and below are plain at a glance. What nobody knows stays empty.
 */
import type { PathPoint } from '../../plug/markets.ts';
import { tint } from './tone.ts';

const MIN = 60_000,
  HOUR = 60 * MIN,
  DAY = 24 * HOUR;
export type Kind = 'row' | 'tile';
export interface Ask {
  path: readonly PathPoint[] | undefined;
  W: number;
  H: number;
  /** Dots in one px. */ k: number;
  kind: Kind;
  tone: 'up' | 'down' | '';
  /** A price that something waits for. */ waits?: number | undefined;
  /** How a price is written: then the highest and the lowest stand beside the candles. */ write?: ((p: number) => string) | undefined;
}
/** One slice as it is drawn. `x`: its middle. `i`: the point of the path it ends with. */
export interface Slot {
  x: number;
  i: number;
  o: number;
  c: number;
  h: number;
  l: number;
  n: number;
  known: boolean;
}
export interface Laid {
  slots: Slot[];
  pitch: number;
  body: number;
  base: number;
  right: number;
  foot: number;
  most: number;
  high: { y: number; word: string } | null;
  low: { y: number; word: string } | null;
  waits: { y: number; out: -1 | 0 | 1 } | null;
  key: string;
}

let pen: CanvasRenderingContext2D | null = null;
const FONT = (k: number): string => `480 ${9.5 * k}px Glass, sans-serif`;
/** Figures of the same length in tabular figures are as wide as each other, so a width is measured once. */
const widths = new Map<string, number>();
export const forget = (): void => widths.clear();
function wide(text: string, k: number): number {
  const id = `${k}|${text.replace(/\d/g, '0')}`,
    had = widths.get(id);
  if (had !== undefined) return had;
  pen ??= document.createElement('canvas').getContext('2d')!;
  (pen as { fontVariantNumeric?: string }).fontVariantNumeric = 'tabular-nums';
  pen.font = FONT(k);
  const w = Math.ceil(pen.measureText(text).width);
  if (widths.size > 400) widths.clear();
  widths.set(id, w);
  return w;
}

/** With fewer points there is no line. */
export const LEAST = 8;
/** Where everything stands. Two that have the same `key` look the same to the last dot. */
export function lay(a: Ask): Laid | null {
  const { path, W, H, k } = a;
  if (!path || path.length < LEAST || W < 8 || H < 6) return null;
  const last = path.at(-1)!,
    now = last.at ?? DAY,
    at = (x: PathPoint): number => x.at ?? x.t * DAY,
    priced = path.findLast((x) => x.p !== undefined),
    first = priced ? priced.p! / (1 + priced.v) : 0;
  const up = (x: PathPoint): number => (x.h === undefined || !first ? x.v : Math.max(x.v, x.h / first - 1)),
    down = (x: PathPoint): number => (x.l === undefined || !first ? x.v : Math.min(x.v, x.l / first - 1)),
    told = (x: PathPoint): boolean => x.h !== undefined && x.l !== undefined;
  let lo = 0,
    hi = 0,
    top = path[1]!,
    bot = path[1]!,
    untold = 0;
  for (let i = 1; i < path.length; i++) {
    const x = path[i]!,
      u = up(x),
      d = down(x);
    if (u > hi) hi = u;
    if (d < lo) lo = d;
    if (u > up(top)) top = x;
    if (d < down(bot)) bot = x;
    if (!told(x) && i > 1) untold++;
  }
  const candles = a.kind === 'tile' && untold < path.length / 2,
    dot = Math.max(1, Math.round(k * 1.5));
  // What something waits for stands in the picture when it is near enough not to press the price flat.
  let waits: Laid['waits'] = null;
  const w = a.waits && first ? a.waits / first - 1 : null,
    was = [lo, hi] as const,
    r0 = hi - lo || 1;
  if (w !== null) {
    if (w > hi && w < hi + r0 * 0.7) hi = w;
    else if (w < lo && w > lo - r0 * 0.7) lo = w;
  }
  const foot = a.kind === 'tile' && H >= 40 ? Math.round(H * 0.15) : 0,
    pad = a.kind === 'tile' ? Math.round(2 * k) : dot + 1,
    y0 = pad,
    y1 = H - 1 - pad - (candles ? foot : 0),
    Y = (v: number): number => Math.round(y0 + ((hi - v) / (hi - lo || 1)) * (y1 - y0));
  if (w !== null) waits = w > hi ? { y: 0, out: 1 } : w < lo ? { y: H - 1, out: -1 } : { y: Y(w), out: 0 };
  // The highest and the lowest are written only when at most half an hour of the day is known by its closes alone.
  const write = candles && first && a.write && untold <= 2 ? a.write : null,
    hw = write ? write(top.h ?? top.p!) : '',
    lw = write ? write(bot.l ?? bot.p!) : '',
    gut = write ? Math.max(wide(hw, k), wide(lw, k)) + Math.round(7 * k) : dot;
  const slots: Slot[] = [];
  let pitch = 0,
    body = 0,
    right = W - gut;
  if (candles) {
    const gaps = path
        .slice(2, -1)
        .map((x, i) => at(x) - at(path[i + 1]!))
        .sort((p, q) => p - q),
      size = gaps[gaps.length >> 1] ?? HOUR,
      least = k >= 1.5 ? 4 : 3;
    let step = 4 * HOUR;
    for (const s of [15 * MIN, 30 * MIN, HOUR, 2 * HOUR, 3 * HOUR])
      if (s >= size * 0.9 && right / (DAY / s + 1) >= least) {
        step = s;
        break;
      }
    const count = DAY / step + 1,
      end = Math.floor((now - 1) / step);
    pitch = Math.max(2, Math.floor(right / count));
    body = pitch > 3 ? (pitch - 1) | 1 : pitch - 1;
    if (body >= pitch) body -= 2;
    right = Math.round(pitch * count);
    let had = 0,
      open: Slot | null = null,
      col = -1;
    for (let i = 1; i < path.length; i++) {
      const x = path[i]!,
        c = Math.floor((at(x) - 1) / step);
      if (x.gap) {
        had = x.v;
        open = null;
        continue;
      }
      if (!open || c !== col) {
        col = c;
        const X = right - (end - c) * pitch - ((pitch + body) >> 1) + (body >> 1);
        if (X < 0) {
          had = x.v;
          open = null;
          continue;
        }
        open = { x: X, i, o: had, c: x.v, h: Math.max(had, x.v), l: Math.min(had, x.v), n: 0, known: told(x) };
        slots.push(open);
      }
      open.i = i;
      open.c = x.v;
      open.h = Math.max(open.h, up(x));
      open.l = Math.min(open.l, down(x));
      open.n += x.n ?? 0;
      had = x.v;
    }
  } else
    for (let i = 0; i < path.length; i++) {
      const x = path[i]!;
      slots.push({
        // its own place on the way, so that a week or a month fills the same width as a day
        x: Math.min(1, Math.max(0, x.t)) * right,
        i,
        o: x.v,
        c: x.v,
        h: i ? up(x) : x.v,
        l: i ? down(x) : x.v,
        n: 0,
        known: !x.gap,
      });
    }
  let most = 0;
  for (const s of slots) if (s.n > most) most = s.n;
  // The heights of all of them in one number, so that telling two pictures apart costs nothing.
  let sum = 7,
    sum2 = 11;
  const mix = (v: number): void => {
    sum = (Math.imul(sum, 31) + v) | 0;
    sum2 = (Math.imul(sum2, 1_000_003) ^ v) | 0;
  };
  for (const s of slots) {
    s.o = Y(s.o);
    s.c = Y(s.c);
    s.h = Y(s.h);
    s.l = Y(s.l);
    s.n = most && foot ? Math.round((s.n / most) * foot) : 0;
    mix(Math.round(s.x));
    mix(s.o);
    mix(s.c);
    mix(s.h);
    mix(s.l);
    mix(s.n);
  }
  const key = `${W}|${H}|${a.kind}|${a.tone}|${Y(0)}|${hw}|${lw}|${waits ? `${waits.y},${waits.out}` : ''}|${slots.length},${sum},${sum2}`;
  return {
    slots,
    pitch,
    body,
    base: Y(0),
    right,
    foot,
    most,
    high: write ? { y: Y(was[1]), word: hw } : null,
    low: write ? { y: Y(was[0]), word: lw } : null,
    waits,
    key,
  };
}

/** Which slice a hand is on. */
export function under(l: Laid, x: number): Slot | null {
  let best: Slot | null = null,
    d = Infinity;
  for (const s of l.slots) {
    const e = Math.abs(s.x - x);
    if (e < d) {
      d = e;
      best = s;
    }
  }
  return best;
}

export function ink(g: CanvasRenderingContext2D, a: Ask, l: Laid | null, on: Slot | null): void {
  const { W, H, k } = a;
  g.clearRect(0, 0, W, H);
  if (!l) return;
  const { slots, body, base, right } = l,
    hair = 1,
    c = a.tone === 'down' ? 'd' : a.tone === 'up' ? 'u' : 't3',
    end = slots.at(-1)!;
  // a day ago
  g.fillStyle = tint('t3', on ? 0.5 : 0.34);
  const dash = Math.max(1, Math.round(k)),
    hole = Math.round(3 * k);
  g.beginPath();
  for (let x = 0; x < right; x += dash + hole) g.rect(x, base, Math.min(dash, right - x), hair);
  g.fill();
  if (l.pitch) {
    const half = body >> 1;
    if (l.foot && l.most) {
      g.fillStyle = tint('t3', 0.17);
      g.beginPath();
      for (const s of slots) if (s.n) g.rect(s.x - half, H - s.n, body, s.n);
      g.fill();
    }
    for (const way of [1, 0] as const) {
      const mine = slots.filter((s) => (s.c <= s.o ? 1 : 0) === way),
        t = way ? 'u' : 'd';
      g.fillStyle = tint(t, 0.62);
      g.beginPath();
      for (const s of mine) g.rect(s.x, s.h, hair, s.l - s.h + 1);
      g.fill();
      g.fillStyle = tint(t, 0.92);
      g.beginPath();
      for (const s of mine) g.rect(s.x - half, Math.min(s.o, s.c), body, Math.max(1, Math.abs(s.c - s.o)));
      g.fill();
    }
  } else {
    g.fillStyle = tint(c, 0.3);
    g.beginPath();
    for (let i = 1; i < slots.length; i++) {
      const s = slots[i]!,
        x = Math.round(slots[i - 1]!.x),
        w = Math.round(s.x) - x;
      // a close alone has no band: its height would be a hair across the picture
      if (s.known && w > 0 && s.l > s.h) g.rect(x, s.h, w, s.l - s.h + 1);
    }
    g.fill();
    g.beginPath();
    slots.forEach((s, i) => (i && s.known ? g.lineTo(s.x, s.c + 0.5) : g.moveTo(s.x, s.c + 0.5)));
    g.strokeStyle = tint(c, 0.96);
    g.lineWidth = Math.max(1, 0.85 * k);
    g.lineJoin = 'round';
    g.lineCap = 'butt';
    g.stroke();
    // What nobody knows is dotted and dim, so the price of now belongs to its line and no way is claimed.
    g.beginPath();
    for (let i = 1; i < slots.length; i++)
      if (!slots[i]!.known) {
        g.moveTo(slots[i - 1]!.x, slots[i - 1]!.c + 0.5);
        g.lineTo(slots[i]!.x, slots[i]!.c + 0.5);
      }
    g.setLineDash([k, 1.6 * k]);
    g.strokeStyle = tint(c, 0.5);
    g.stroke();
    g.setLineDash([]);
  }
  if (l.waits) {
    const { y, out } = l.waits;
    g.fillStyle = tint('t4', 0.7);
    if (out) {
      const s = Math.round(2.5 * k),
        x = right + s + Math.round(3 * k);
      g.beginPath();
      g.moveTo(x - s, out > 0 ? s : H - s);
      g.lineTo(x + s, out > 0 ? s : H - s);
      g.lineTo(x, out > 0 ? 0 : H);
      g.fill();
    } else for (let x = 0; x < right; x += 4 * k + 3 * k) g.fillRect(Math.round(x), y, Math.round(4 * k), hair);
  }
  if (l.high && l.low) {
    g.font = FONT(k);
    g.textAlign = 'right';
    g.textBaseline = 'alphabetic';
    (g as { fontVariantNumeric?: string }).fontVariantNumeric = 'tabular-nums';
    g.fillStyle = tint('t3', 0.56);
    const cap = Math.round(6.8 * k),
      a1 = Math.max(cap, Math.min(H - cap - 5 * k, l.high.y + (cap >> 1))),
      z = Math.max(a1 + cap + 4 * k, Math.min(H, l.low.y + (cap >> 1)));
    g.fillText(l.high.word, W, a1);
    g.fillText(l.low.word, W, z);
  }
  // the last price, or the one under the hand
  const s = on ?? end,
    y = s.c + 0.5,
    x = s.x + 0.5,
    r = 1.5 * k;
  if (on) {
    g.fillStyle = tint('t1', 0.5);
    g.fillRect(Math.round(s.x), 0, hair, H);
  }
  g.beginPath();
  g.arc(x, y, r + 1.1 * k, 0, 7);
  g.fillStyle = tint('g0', 0.9);
  g.fill();
  g.beginPath();
  g.arc(x, y, r, 0, 7);
  g.fillStyle = on || l.pitch ? '#fff' : tint(c);
  g.fill();
}
