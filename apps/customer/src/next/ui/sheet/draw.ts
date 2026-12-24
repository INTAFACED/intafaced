/** Draws a line of the sheet: on the left what the price did, on the right where something happens by itself. Every edge stands on a pixel of the screen. */
import type { Candle } from '../../plug.ts';
import { plain } from './figures.ts';
import type { Mark } from './rows.ts';
import { placeOf, REACH } from './moment.ts';

export const C = {
  up: '#54d873',
  dn: '#f4734f',
  warn: '#e8bd62',
  ink: '#dfe3e1',
  soft: '#969d9b',
  grid: 'rgba(255,255,255,.045)',
  base: 'rgba(255,255,255,.2)',
  faint: 'rgba(255,255,255,.12)',
  was: 'rgba(255,255,255,.42)',
  calm: 'rgba(222,226,223,.62)',
  level: 'rgba(241,234,216,.34)',
  usual: 'rgba(255,255,255,.085)',
  axis: 'rgba(255,255,255,.13)',
  ground: '#0c0d0d',
};
export interface Pen {
  g: CanvasRenderingContext2D;
  k: number;
  w: number;
  h: number;
}
/** A canvas in the pixels of the screen. `k`: so many of them make one of ours. */
export function pen(c: HTMLCanvasElement, w: number, h: number): Pen {
  const k = devicePixelRatio,
    W = Math.max(1, Math.round(w * k)),
    H = Math.max(1, Math.round(h * k));
  if (c.width !== W || c.height !== H) {
    c.width = W;
    c.height = H;
    c.style.width = `${W / k}px`;
    c.style.height = `${H / k}px`;
  }
  const g = c.getContext('2d')!;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, W, H);
  return { g, k, w: W, h: H };
}
/** One pixel of the screen, or two where a pixel is too thin to be seen. */
export const hair = (k: number): number => Math.max(1, Math.round(k * 0.75));
export const upright = (p: Pen, x: number, from: number, to: number, color: string, width = hair(p.k)): void => {
  p.g.fillStyle = color;
  p.g.fillRect(Math.round(x), from, width, to - from);
};
export const level = (p: Pen, y: number, from: number, to: number, color: string, height = hair(p.k)): void => {
  p.g.fillStyle = color;
  p.g.fillRect(from, Math.round(y), to - from, height);
};
export function dotted(p: Pen, y: number, from: number, to: number, color: string): void {
  const s = hair(p.k),
    gap = Math.round(4 * p.k);
  p.g.fillStyle = color;
  for (let x = from; x < to; x += gap) p.g.fillRect(Math.round(x), Math.round(y), s, s);
}

export interface Then {
  from: number;
  to: number;
  grid: readonly number[];
}
export interface Past {
  list: readonly Candle[];
  /** The dotted line: where they got in, or where this time began. */ base: number | null;
  /** Before this it wasn't theirs. */ since: number | null;
  /** And after this it wasn't any more. */ until?: number;
  short: boolean;
  /** This value stands in the middle of the height, so that what is drawn beside it goes on from there. */ about?: number;
  /** Not a trade: one calm colour, on the same scale as its neighbours. The number is that scale, as a share of the price. */ calm?: number;
  last: number | null;
  fills: readonly { t: number; p: number; buy: boolean }[];
}

export function past(p: Pen, right: number, t: Then, x: Past, pad: number, weight = 1.35): { y(v: number): number } | null {
  const { g, k, h } = p,
    W = Math.round(right * k),
    at = (time: number): number => ((time - t.from) / (t.to - t.from)) * W;
  for (const d of t.grid) upright(p, at(d), 0, h, C.grid);
  const list = x.list,
    first = list.findIndex((c) => c.t >= t.from);
  if (first < 0 || !list.length) return null;
  const pts: [number, number][] = [];
  for (let i = Math.max(0, first - 1); i < list.length; i++) {
    const c = list[i]!,
      next = list[i + 1];
    pts.push([Math.max(0, at(next ? next.t : t.to)), next ? c.c : (x.last ?? c.c)]);
  }
  if (pts.length < 2) return null;
  const vs = pts.map((q) => q[1]),
    base = x.base,
    near = base !== null ? [base] : [];
  let lo = Math.min(...vs),
    hi = Math.max(...vs);
  const span = hi - lo || hi * 0.001;
  for (const b of near) {
    if (b < lo && lo - b < span) lo = b;
    if (b > hi && b - hi < span) hi = b;
  }
  if (x.calm !== undefined) {
    const least = x.calm * (base ?? hi);
    if (hi - lo < least) {
      const mid = (hi + lo) / 2;
      lo = mid - least / 2;
      hi = mid + least / 2;
    }
  }
  if (x.about !== undefined) {
    const far = Math.max(hi - x.about, x.about - lo, x.about * 0.0005);
    lo = x.about - far;
    hi = x.about + far;
  }
  const P = pad * k,
    y = (v: number): number => P + (1 - (v - lo) / (hi - lo || 1)) * (h - 2 * P);
  const way = (): void => {
    g.beginPath();
    pts.forEach(([a, v], n) => (n ? g.lineTo(a, y(v)) : g.moveTo(a, y(v))));
  };
  g.lineJoin = 'round';
  g.lineCap = 'butt';
  g.lineWidth = Math.max(1, weight * k);
  const begin = x.since !== null ? Math.max(0, Math.min(W, at(x.since))) : 0,
    end = x.until === undefined ? W : Math.max(begin, Math.min(W, at(x.until)));
  if (begin > 0) {
    g.save();
    g.beginPath();
    g.rect(0, 0, begin, h);
    g.clip();
    way();
    g.strokeStyle = 'rgba(255,255,255,.28)';
    g.stroke();
    g.restore();
  }
  if (end < W) {
    g.save();
    g.beginPath();
    g.rect(end, 0, W - end, h);
    g.clip();
    way();
    g.strokeStyle = 'rgba(255,255,255,.28)';
    g.stroke();
    g.restore();
  }
  if (base === null) {
    way();
    g.strokeStyle = C.soft;
    g.stroke();
    return { y };
  }
  const by = Math.max(0, Math.min(h, y(base)));
  if (x.calm !== undefined) {
    dotted(p, by, 0, W, C.faint);
    way();
    g.strokeStyle = C.calm;
    g.stroke();
    return { y };
  }
  for (const side of [0, 1] as const) {
    const good = (side === 0) !== x.short,
      color = good ? C.up : C.dn;
    g.save();
    g.beginPath();
    if (side === 0) g.rect(begin, 0, end - begin, by);
    else g.rect(begin, by, end - begin, h - by);
    g.clip();
    way();
    const lastX = pts.at(-1)![0],
      firstX = Math.max(begin, pts[0]![0]);
    g.strokeStyle = color;
    g.stroke();
    g.lineTo(lastX, by);
    g.lineTo(firstX, by);
    g.closePath();
    g.globalAlpha = 0.11;
    g.fillStyle = color;
    g.fill();
    g.restore();
  }
  if (by > 0 && by < h) dotted(p, by, begin, end, C.base);
  for (const f of x.fills) {
    const a = at(f.t);
    if (a < 2 || a > W) continue;
    if (f.t < (x.since ?? 0) - 60_000) {
      const q = Math.max(1, Math.round(1.1 * k)),
        v = Math.round(Math.max(3 * k, Math.min(h - 3 * k, y(f.p))));
      g.fillStyle = 'rgba(255,255,255,.4)';
      g.fillRect(Math.round(a) - (q >> 1), f.buy ? v : v - Math.round(4 * k), q, Math.round(4 * k));
      continue;
    }
    const s = Math.max(3, Math.round(3.2 * k)),
      v = Math.max(s, Math.min(h - s, y(f.p)));
    g.beginPath();
    if (f.buy) {
      g.moveTo(a, v - s);
      g.lineTo(a + s, v + s * 0.8);
      g.lineTo(a - s, v + s * 0.8);
    } else {
      g.moveTo(a, v + s);
      g.lineTo(a + s, v - s * 0.8);
      g.lineTo(a - s, v - s * 0.8);
    }
    g.closePath();
    g.lineWidth = Math.max(2, 1.6 * k);
    g.strokeStyle = C.ground;
    g.stroke();
    g.fillStyle = C.ink;
    g.fill();
  }
  return { y };
}

/** What a place held, as a line, and beside each step what came in or went out. */
export function kept(
  p: Pen,
  right: number,
  t: Then,
  line: readonly { t: number; v: number }[],
  moved: readonly { t: number; v: number }[],
  calm: number,
): void {
  const { g, k } = p,
    W = Math.round(right * k),
    at = (time: number): number => Math.max(0, Math.min(1, (time - t.from) / (t.to - t.from))) * W;
  for (const d of t.grid) upright(p, at(d), 0, p.h, C.grid);
  if (line.length < 2) return;
  let lo = Math.min(...line.map((q) => q.v)),
    hi = Math.max(...line.map((q) => q.v));
  const least = Math.max(hi * calm, 1);
  if (hi - lo < least) {
    const mid = (hi + lo) / 2;
    lo = mid - least / 2;
    hi = mid + least / 2;
  }
  const P = 5 * k,
    y = (v: number): number => P + (1 - (v - lo) / (hi - lo)) * (p.h - 2 * P);
  dotted(p, y(line[0]!.v), 0, W, C.faint);
  g.beginPath();
  line.forEach((q, i) => (i ? g.lineTo(at(q.t), y(q.v)) : g.moveTo(at(q.t), y(q.v))));
  g.lineJoin = 'round';
  g.lineWidth = Math.max(1, 1.25 * k);
  g.strokeStyle = C.calm;
  g.stroke();
  g.font = `500 ${11 * k}px Inter`;
  g.textBaseline = 'middle';
  let free = Infinity;
  for (const f of [...moved].reverse()) {
    const x = at(f.t),
      words = `${f.v > 0 ? '+' : '−'}$${plain(Math.abs(f.v), Math.abs(f.v) % 1 ? 2 : 0)}`,
      wide = g.measureText(words).width,
      left = x - wide - 7 * k;
    if (x > free || left < 0) continue;
    g.fillStyle = C.ground;
    g.fillRect(left - 4 * k, 0, wide + 8 * k, p.h);
    g.fillStyle = f.v > 0 ? C.up : C.soft;
    g.fillText(words, left, p.h / 2 + 0.5 * k);
    free = left - 8 * k;
  }
}

export interface Ahead {
  marks: readonly Mark[];
  /** Where it has been in this time, against the price now: lowest, highest and where it began. */ been:
    readonly [number, number, number] | null;
  side: 'long' | 'short' | null;
  /** Over: where they got in and out, and whether it paid. */ over?: { from: number; to: number; won: boolean };
}
/** Right of now: the same scale for every line, a fall to the left of its middle and a rise to the right. */
export function ahead(p: Pen, then: number, wide: number, x: Ahead): void {
  const { g, k, h } = p,
    at = (m: number): number => placeOf(m, then, wide) * k,
    L = Math.round(at(-REACH)),
    R = Math.round(at(REACH)),
    mid = Math.round(at(0)),
    cy = Math.round(h / 2),
    one = hair(k);
  /** It goes on beyond this side of the scale. */
  const arrow = (m: number, color: string): void => {
    const s = 3 * k,
      e = m < 0 ? L - 3 * k : R + 5 * k,
      d = m < 0 ? -1 : 1;
    g.beginPath();
    g.moveTo(e - d * s, cy - s);
    g.lineTo(e, cy);
    g.lineTo(e - d * s, cy + s);
    g.strokeStyle = color;
    g.lineWidth = Math.max(1, 1.2 * k);
    g.stroke();
  };
  if (x.been) {
    const [lo, hi, was] = x.been,
      t = Math.round(3.5 * k),
      a = Math.round(at(lo)),
      b = Math.round(at(hi));
    g.fillStyle = C.usual;
    g.fillRect(a, cy - t, Math.max(one, b - a), 2 * t);
    if (Math.abs(was) <= REACH) {
      g.fillStyle = C.was;
      g.fillRect(Math.round(at(was)) - Math.floor(one / 2), cy - t, Math.max(one, Math.round(1.4 * k)), 2 * t);
    }
    if (lo < -REACH) arrow(-1, C.was);
    if (hi > REACH) arrow(1, C.was);
  }
  level(p, cy - Math.floor(one / 2), L, R, C.axis, one);
  if (x.over) {
    const a = Math.round(at(x.over.from)),
      b = Math.round(at(x.over.to)),
      t = Math.max(2, Math.round(2 * k)),
      c = x.over.won ? C.up : C.dn;
    g.fillStyle = c;
    g.globalAlpha = 0.55;
    g.fillRect(Math.min(a, b), cy - Math.floor(t / 2), Math.abs(b - a), t);
    g.globalAlpha = 1;
    g.fillStyle = C.soft;
    g.beginPath();
    g.arc(a, cy, 2.2 * k, 0, 7);
    g.fill();
    g.fillStyle = c;
    g.beginPath();
    g.arc(b, cy, 2.8 * k, 0, 7);
    g.fill();
  }
  const reach = Math.max(2, Math.round(2 * k));
  for (const m of x.marks) {
    if (m.kind !== 'stop' && m.kind !== 'target') continue;
    const a = at(m.at),
      color = m.kind === 'stop' ? C.dn : C.up;
    g.globalAlpha = 0.55;
    g.fillStyle = color;
    g.fillRect(Math.min(mid, a), cy - Math.floor(reach / 2), Math.abs(a - mid), reach);
    g.globalAlpha = 1;
  }
  for (const m of x.marks) {
    const out = Math.abs(m.at) > REACH,
      a = Math.round(at(m.at)),
      w = Math.max(2, Math.round(2 * k)),
      t = Math.round(5.5 * k);
    if (m.kind === 'stop' || m.kind === 'target') {
      const color = m.kind === 'stop' ? C.dn : C.up;
      if (out) arrow(m.at, color);
      else {
        g.fillStyle = color;
        g.fillRect(a - (w >> 1), cy - t, w, 2 * t);
      }
    } else if (m.kind === 'liquidation') {
      if (!out) {
        g.fillStyle = C.dn;
        g.fillRect(a - 3 * k, cy - 3 * k, 6 * k, 6 * k);
      }
    } else if (!out) {
      const s = 2.6 * k;
      g.fillStyle = C.ground;
      g.strokeStyle = C.ink;
      g.lineWidth = Math.max(1, 1.1 * k);
      g.beginPath();
      g.arc(a, cy, s, 0, 7);
      g.fill();
      g.stroke();
    }
  }
}
