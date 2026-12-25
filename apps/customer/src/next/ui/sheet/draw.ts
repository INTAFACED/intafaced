/** The account's worth over time. Every edge stands on a pixel of the screen. */
import type { Candle } from '../../plug.ts';

export const C = {
  up: '#54d873',
  dn: '#f4734f',
  soft: '#969d9b',
  grid: 'rgba(255,255,255,.045)',
  base: 'rgba(255,255,255,.2)',
  level: 'rgba(241,234,216,.34)',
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
  /** The dotted line at the first recorded worth in this span. */ base: number | null;
  /** Today's value stands in the middle of the height and at the end of the line. */
  last: number;
}

export function past(p: Pen, right: number, t: Then, x: Past, pad: number, weight: number): { y(v: number): number } | null {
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
    pts.push([Math.max(0, at(next ? next.t : t.to)), next ? c.c : x.last]);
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
  const far = Math.max(hi - x.last, x.last - lo, x.last * 0.0005);
  lo = x.last - far;
  hi = x.last + far;
  const P = pad * k,
    y = (v: number): number => P + (1 - (v - lo) / (hi - lo || 1)) * (h - 2 * P);
  const way = (): void => {
    g.beginPath();
    pts.forEach(([a, v], n) => (n ? g.lineTo(a, y(v)) : g.moveTo(a, y(v))));
  };
  g.lineJoin = 'round';
  g.lineCap = 'butt';
  g.lineWidth = Math.max(1, weight * k);
  if (base === null) {
    way();
    g.strokeStyle = C.soft;
    g.stroke();
    return { y };
  }
  const by = Math.max(0, Math.min(h, y(base)));
  for (const side of [0, 1] as const) {
    const color = side === 0 ? C.up : C.dn;
    g.save();
    g.beginPath();
    if (side === 0) g.rect(0, 0, W, by);
    else g.rect(0, by, W, h - by);
    g.clip();
    way();
    const lastX = pts.at(-1)![0],
      firstX = pts[0]![0];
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
  if (by > 0 && by < h) dotted(p, by, 0, W, C.base);
  return { y };
}
