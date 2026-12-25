/**
 * The way into the desk: it loads where it stands. Nothing flies and nothing zooms. The running desk lies under one canvas; the canvas turns black over
 * Home, hairlines trace the desk's own boxes on it, and then it is erased: the lists row by row, the book from its price outwards, the charts candle by
 * candle as time runs. So what appears is always the desk itself, never a picture of it.
 *
 * Here is only where things stand (`measure`) and what the canvas shows at one moment (`paint`), in the screen's own dots. `paint` keeps nothing between
 * two calls: it can stop anywhere, run backwards and be photographed. Who starts it and when the two screens change places: load-shell.ts.
 */
/** `still`: nothing is written there, so it opens without a light. `drawn`: a small chart, which opens from left to right in one piece. */
export interface Row {
  y: number;
  h: number;
  still?: boolean;
  drawn?: boolean;
}
/** One box of the desk. It opens from the row `mid` outwards, or, when it is `swept`, from left to right. */
export interface Part {
  x: number;
  y: number;
  w: number;
  h: number;
  round: number;
  /** The bars above and below stand on the bare ground: they have no edge to trace. */ bare: boolean;
  rows: readonly Row[];
  mid: number;
  swept: boolean;
  /** Where a chart's newest candle ends, from the left edge of its box, and how far it is from one to the next. */ candles: {
    end: number;
    step: number;
  } | null;
  /** Its place in the order, 0 first. */ turn: number;
  /** How far it stands from the button, 0 to 1. */ far: number;
  /** Radial distance from the main chart's center outward, 0 to 1 (0 for the main chart itself). */ fromChart: number;
  /** The one chart that is clearly larger than all others: it takes a little longer. */ main: boolean;
}
export interface Place {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface Stage {
  w: number;
  h: number;
  /** The screen's dots in one point. */ k: number;
  door: Place;
  parts: readonly Part[];
}
export type Pen = CanvasRenderingContext2D;
/** `front`: the canvas covers everything, so the screens may change places. `shows`: this place has opened, so a press there may reach it: nobody presses what they can't see. */
export interface Take {
  ms: number;
  front: number;
  paint(c: Pen, ms: number, s: Stage): void;
  shows(ms: number, s: Stage, x: number, y: number): boolean;
}

const cut = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v),
  part = (v: number, from: number, to: number): number => cut((v - from) / (to - from));
const out = (v: number): number => 1 - (1 - v) ** 3,
  both = (v: number): number => (v < 0.5 ? 4 * v ** 3 : 1 - (-2 * v + 2) ** 3 / 2);

// ---------------------------------------------------------------- where the desk stands

/** The largest chart, then the book from its price, then what is this person's own. */
const TURNS: Readonly<Record<string, number>> = {
  topbar: 0,
  strip: 0,
  chart: 0,
  book: 1,
  trades: 1,
  ticket: 2,
  watchlist: 3,
  account: 3,
  positions: 4,
  orders: 5,
  history: 5,
  funding: 5,
  foot: 5,
};
/** The boxes as the page has them now; null while there is no desk yet. `z`: how large the frame stands in the window, `dpr`: the dots of a point, `W` and `H`: the window in dots. */
export function measure(doc: Document | null | undefined, z: number, dpr: number, W: number, H: number, at: Place): Stage | null {
  const boxes = [...(doc?.querySelectorAll<HTMLElement>('.summit :is(.topbar,.foot,.box:not([hidden]))') ?? [])];
  if (!doc || boxes.length < 3) return null;
  // The browser puts every edge on a whole dot by rounding it, so the lines do the same.
  const k = z * dpr,
    dot = (v: number): number => Math.round(v * k),
    door: Place = { x: Math.round(at.x * dpr), y: Math.round(at.y * dpr), w: Math.round(at.w * dpr), h: Math.round(at.h * dpr) },
    away = Math.hypot(W, H),
    parts: Part[] = [];
  for (const e of boxes) {
    const panel = e.matches('.box') ? e.querySelector('.panel') : e,
      r = panel?.getBoundingClientRect();
    if (!panel || !r || r.width < 8 || r.height < 8) continue;
    const kind = e.dataset.box?.replace(/\d+$/, '') ?? (e.matches('.topbar') ? 'topbar' : 'foot'),
      x = Math.max(0, dot(r.left)),
      y = Math.max(0, dot(r.top)),
      right = Math.min(W, dot(r.right)),
      low = Math.min(H, dot(r.bottom)),
      swept = kind === 'chart';
    const one: Part = {
      x,
      y,
      w: right - x,
      h: low - y,
      bare: !e.matches('.box'),
      round: e.matches('.box') ? 8 * k : 0,
      rows: [],
      mid: 0,
      swept,
      candles: swept ? candlesOf(panel, k, x) : null,
      turn: TURNS[kind] ?? 4,
      far: Math.hypot(Math.max(0, x - door.x), Math.max(0, door.y - low)) / away,
      fromChart: 0,
      main: false,
    };
    parts.push(one);
  }
  if (!parts.length) return null;
  // The largest chart comes first, the others after it, near before far. Charts of one size differ by a dot from rounding: then the one at the top left leads, and all run alike.
  const size = (p: Part): number => p.w * p.h,
    charts = parts.filter((p) => p.swept).sort((a, b) => a.x + a.y - b.x - b.y),
    most = Math.max(...charts.map(size)),
    first = charts.find((p) => size(p) > most * 0.95),
    others = charts.filter((p) => p !== first);
  others.forEach((p, i) => {
    p.turn = 1.6 + (i * 2.4) / Math.max(3, others.length);
  });
  if (first) first.main = others.every((p) => size(p) * 1.5 < size(first));
  // Distance outward from the main chart's center so first-visit hairlines radiate from the chart across the desk once.
  const cx = first ? first.x + first.w / 2 : W * 0.35,
    cy = first ? first.y + first.h / 2 : H * 0.35,
    dists = parts.map((p) => (p === first ? 0 : Math.hypot(p.x + p.w / 2 - cx, p.y + p.h / 2 - cy))),
    maxDist = Math.max(1, ...dists);
  parts.forEach((p, i) => {
    p.fromChart = p === first ? 0 : dists[i]! / maxDist;
  });
  return { w: W, h: H, k: dpr, door, parts };
}
/** Where a chart has drawn its candles: it says so on its canvas (ui/desk/chart/stage.ts). */
export interface Drawn extends HTMLCanvasElement {
  candles?: { /** The middle of the newest one. */ last: number; step: number };
}
function candlesOf(panel: Element, k: number, x: number): Part['candles'] {
  for (const c of panel.querySelectorAll<Drawn>('canvas'))
    if (c.candles && c.candles.step * k >= 3)
      return {
        end: Math.round(c.getBoundingClientRect().left * k) - x + (c.candles.last + c.candles.step / 2) * k,
        step: c.candles.step * k,
      };
  return null;
}

// ---------------------------------------------------------------- the hand that draws

const INK = '233,239,237',
  ink = (a: number): string => `rgba(${INK},${a})`,
  GROUND = '5,6,6',
  hair = (s: Stage): number => Math.max(1, Math.floor(s.k / 1.4));
const bar = (c: Pen, x: number, y: number, w: number, h: number, a: number): void => {
  if (a > 0.003 && w > 0 && h > 0) {
    c.fillStyle = ink(a);
    c.fillRect(x, y, w, h);
  }
};
const cover = (c: Pen, s: Stage, a: number): void => {
  c.fillStyle = `rgba(${GROUND},${a})`;
  c.fillRect(0, 0, s.w, s.h);
};
/** A chart loads as time runs: whole candles, never half of one, and on from the newest with the same step to where its prices are written. */
function reach(b: Part, q: number): number {
  let to = b.w * q;
  if (b.candles && q < 1) to = b.candles.end + Math.floor((to - b.candles.end) / b.candles.step) * b.candles.step;
  return Math.min(b.w, Math.round(to));
}
/** A luminous hairline glides over the already-live chart without hiding a single candle. */
function sweepLive(c: Pen, s: Stage, b: Part, q: number): void {
  const to = reach(b, q);
  if (to <= 0 || q >= 1) return;
  const x = b.x + to,
    tail = Math.min(to, Math.round((b.main ? 0.16 : 0.22) * b.w));
  const g = c.createLinearGradient(x - tail, 0, x, 0);
  g.addColorStop(0, ink(0));
  g.addColorStop(1, ink(0.065 * (1 - q ** 4)));
  c.fillStyle = g;
  c.fillRect(x - tail, b.y, tail, b.h);
  if (to < b.w) bar(c, x, b.y, hair(s), b.h, 0.85 * (1 - q ** 6));
}
/** The edges of a box, from the corner nearest to the button both ways round, with a brighter tip. Round where the box is round. */
function trace(c: Pen, s: Stage, b: Part, q: number, a: number): void {
  if (b.bare || q <= 0 || a <= 0.003) return;
  const t = hair(s),
    h = t / 2,
    x = b.x + h,
    y = b.y + h,
    X = b.x + b.w - h,
    Y = b.y + b.h - h,
    r = Math.max(0, Math.min(b.round - h, b.w / 2, b.h / 2)),
    length = b.w + b.h - 2 * r * (2 - Math.PI / 2) + (r * Math.PI) / 2,
    tip = Math.min(length * 0.3, 34 * s.k);
  c.lineWidth = t;
  c.lineCap = 'butt';
  for (const up of [true, false]) {
    // Both halves begin in the middle of the round corner at the bottom left.
    const p = new Path2D(),
      half = Math.PI / 4;
    if (up) {
      p.arc(x + r, Y - r, r, Math.PI * 0.75, Math.PI);
      p.lineTo(x, y + r);
      p.arc(x + r, y + r, r, Math.PI, Math.PI * 1.5);
      p.lineTo(X - r, y);
      p.arc(X - r, y + r, r, -Math.PI / 2, -half);
    } else {
      p.arc(x + r, Y - r, r, Math.PI * 0.75, Math.PI / 2, true);
      p.lineTo(X - r, Y);
      p.arc(X - r, Y - r, r, Math.PI / 2, 0, true);
      p.lineTo(X, y + r);
      p.arc(X - r, y + r, r, 0, -half, true);
    }
    c.strokeStyle = ink(a);
    c.setLineDash(q < 1 ? [length * q, length * 2] : []);
    c.lineDashOffset = 0;
    c.stroke(p);
    if (q < 1) {
      c.strokeStyle = ink(0.9 * (1 - q ** 4));
      c.setLineDash([tip * Math.min(1, q * 4), length * 2]);
      c.lineDashOffset = -Math.max(0, length * q - tip);
      c.stroke(p);
    }
  }
  c.setLineDash([]);
  c.lineDashOffset = 0;
}
/** The button's own edge stays for a moment when Home is gone: from there the lines set out. */
function leaves(c: Pen, s: Stage, a: number): void {
  if (a > 0.003) {
    edge(c, s);
    c.strokeStyle = ink(a);
    c.stroke();
  }
}
function edge(c: Pen, s: Stage): void {
  const { x, y, w, h } = s.door,
    t = hair(s);
  c.lineWidth = t;
  c.beginPath();
  c.roundRect(x + t / 2, y + t / 2, w - t, h - t, 8 * s.k);
}

// ---------------------------------------------------------------- in, back, and while it waits

/** First visit of a session: hairlines radiate outward from the main chart once over the living desk (~760 ms), with zero dim over numbers. */
export const LOADS_FIRST: Take = {
  ms: 760,
  front: 0,
  paint(c, ms, s) {
    c.clearRect(0, 0, s.w, s.h);
    if (ms >= this.ms) return;
    const alpha = 0.58 * (1 - part(ms, 520, this.ms));
    for (const b of s.parts) {
      const start = b.main ? 0 : 95 + b.fromChart * 265;
      if (b.swept) {
        const q = both(part(ms, b.main ? 25 : start + 25, b.main ? 470 : start + 265));
        sweepLive(c, s, b, q);
      }
      trace(c, s, b, out(part(ms, start, start + 250)), alpha);
    }
    leaves(c, s, 0.55 * (1 - part(ms, 0, 110)));
  },
  shows() {
    return true;
  },
};
/** Repeated visits: quick ~85 ms hairline radiating from the main chart over the already-live desk, zero dim and zero block. */
export const LOADS: Take = {
  ms: 85,
  front: 0,
  paint(c, ms, s) {
    c.clearRect(0, 0, s.w, s.h);
    if (ms >= this.ms) return;
    const alpha = 0.5 * (1 - part(ms, 45, this.ms));
    for (const b of s.parts) {
      const start = b.main ? 0 : b.fromChart * 18;
      if (b.swept) sweepLive(c, s, b, both(part(ms, start, start + (b.main ? 72 : 60))));
      trace(c, s, b, out(part(ms, start, start + 52)), alpha);
    }
    leaves(c, s, 0.55 * (1 - part(ms, 0, 45)));
  },
  shows() {
    return true;
  },
};
/** The way back: Home appears at once under a brief, calm veil that lets presses pass straight through. */
export const BACK: Take = {
  ms: 85,
  front: 0,
  paint(c, ms, s) {
    c.clearRect(0, 0, s.w, s.h);
    if (ms < this.ms) cover(c, s, 0.22 * (1 - out(part(ms, 0, this.ms))));
  },
  shows() {
    return true;
  },
};
/** Nothing stands there to trace yet: never black out the screen — keep only a calm light moving round the Door edge. */
const DIM = 0.62;
export function waiting(c: Pen, ms: number, s: Stage): void {
  c.clearRect(0, 0, s.w, s.h);
  const all = 2 * (s.door.w + s.door.h) - 8 * s.k * (8 - 2 * Math.PI);
  leaves(c, s, 0.3);
  edge(c, s);
  c.strokeStyle = ink(0.95);
  c.setLineDash([all * 0.18, all * 0.82]);
  c.lineDashOffset = -all * ((ms / 900) % 1);
  c.stroke();
  c.setLineDash([]);
  c.lineDashOffset = 0;
}
/** After waiting Home is dark already, and doesn't get lighter again. */
export function dim(c: Pen, s: Stage): void {
  c.globalCompositeOperation = 'destination-over';
  cover(c, s, DIM);
  c.globalCompositeOperation = 'source-over';
}
