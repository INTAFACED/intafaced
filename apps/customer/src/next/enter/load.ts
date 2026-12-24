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
/** `front`: the canvas covers everything, so the screens may change places. `stands`: the boxes stand, so the keys are heard. `shows`: this place has opened, so a press there may reach it: nobody presses what they can't see. */
export interface Take {
  ms: number;
  front: number;
  stands: number;
  paint(c: Pen, ms: number, s: Stage): void;
  shows(ms: number, s: Stage, x: number, y: number): boolean;
}

const cut = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v),
  part = (v: number, from: number, to: number): number => cut((v - from) / (to - from));
const out = (v: number): number => 1 - (1 - v) ** 3,
  out5 = (v: number): number => 1 - (1 - v) ** 5,
  both = (v: number): number => (v < 0.5 ? 4 * v ** 3 : 1 - (-2 * v + 2) ** 3 / 2),
  mix = (a: number, b: number, t: number): number => a + (b - a) * t;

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
/** What makes a row in any box. */
const ROWS = '.head,.tools,.labels,.level,.mid,.watchrow,tr,.subhead,.orderForm>*,.bookRest>*,.wallet>*';
/** The boxes and the rows as the page has them now; null while there is no desk yet. `z`: how large the frame stands in the window, `dpr`: the dots of a point, `W` and `H`: the window in dots. */
export function measure(doc: Document | null | undefined, z: number, dpr: number, W: number, H: number, at: Place): Stage | null {
  const boxes = [...(doc?.querySelectorAll<HTMLElement>('.summit :is(.topbar,.foot,.box:not([hidden]))') ?? [])];
  if (!doc || boxes.length < 3) return null;
  // The browser puts every edge on a whole dot by rounding it, so the lines do the same.
  const k = z * dpr,
    dot = (v: number): number => Math.round(v * k),
    door: Place = { x: Math.round(at.x * dpr), y: Math.round(at.y * dpr), w: Math.round(at.w * dpr), h: Math.round(at.h * dpr) },
    least = Math.max(4, Math.round(9 * k)),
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
      swept = kind === 'chart',
      cuts = new Set<number>(),
      spans: [number, number][] = [],
      drawn: [number, number][] = [];
    let mid = NaN;
    if (!swept)
      for (const q of panel.querySelectorAll(ROWS)) {
        const a = q.getBoundingClientRect();
        if (a.height < 4 || !a.width) continue;
        spans.push([dot(a.top), dot(a.bottom)]);
        for (const v of [dot(a.top), dot(a.bottom)]) if (v > y && v < low) cuts.add(v);
        if (kind === 'book' && q.matches('.mid')) mid = (a.top + a.height / 2) * k;
      }
    // A small chart in a list stays in one piece, unless rows lie over it.
    if (!swept)
      for (const q of panel.querySelectorAll('svg,canvas')) {
        const a = q.getBoundingClientRect(),
          up = Math.max(y, dot(a.top)),
          end = Math.min(low, dot(a.bottom));
        if (a.height < 30 || !a.width || end - up < least || [...cuts].some((v) => v > up + 3 && v < end - 3)) continue;
        drawn.push([up, end]);
        for (const v of [up, end]) if (v > y && v < low) cuts.add(v);
      }
    // Every dot of the box belongs to one row, and none is so thin that it would flicker.
    const edges = [y];
    for (const v of [...cuts].sort((a, b) => a - b)) if (v - edges.at(-1)! >= least) edges.push(v);
    if (edges.length > 1 && low - edges.at(-1)! < least) edges.pop();
    edges.push(low);
    const rows = edges.slice(1).flatMap((v, i): Row[] => {
      const from = edges[i]!,
        at = (from + v) / 2,
        over = ([a, b]: [number, number]): boolean => a <= at && b >= at;
      if (drawn.some(over)) return [{ y: from, h: v - from, drawn: true }];
      if (!spans.some(over)) return [{ y: from, h: v - from, still: true }];
      const n = v - from > 3.2 * dot(20) ? Math.round((v - from) / dot(20)) : 1;
      return Array.from({ length: n }, (_, j) => {
        const a = Math.round(mix(from, v, j / n));
        return { y: a, h: Math.round(mix(from, v, (j + 1) / n)) - a };
      });
    });
    const one: Part = {
      x,
      y,
      w: right - x,
      h: low - y,
      bare: !e.matches('.box'),
      round: e.matches('.box') ? (parseFloat(doc.defaultView!.getComputedStyle(panel).borderTopLeftRadius) || 0) * k : 0,
      rows,
      mid:
        mid === mid
          ? Math.max(
              0,
              rows.findIndex((q) => mid < q.y + q.h),
            )
          : 0,
      swept,
      candles: swept ? candlesOf(panel, k, x) : null,
      turn: TURNS[kind] ?? 4,
      far: Math.hypot(Math.max(0, x - door.x), Math.max(0, door.y - low)) / away,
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
/** Black over the boxes; between them the desk's own ground comes up as `gaps` goes to nothing. */
function shut(c: Pen, s: Stage, gaps: number): void {
  if (gaps >= 1) {
    cover(c, s, 1);
    return;
  }
  if (gaps > 0) {
    const p = new Path2D();
    p.rect(0, 0, s.w, s.h);
    for (const b of s.parts) p.rect(b.x, b.y, b.w, b.h);
    c.fillStyle = `rgba(${GROUND},${gaps})`;
    c.fill(p, 'evenodd');
  }
  c.fillStyle = `rgb(${GROUND})`;
  for (const b of s.parts) c.fillRect(b.x, b.y, b.w, b.h);
}
/** A row opens from a hairline to its full height, and for a moment it is a little brighter than it will be. */
function open(c: Pen, s: Stage, b: Part, r: Row, q: number): void {
  if (q <= 0) return;
  if (q >= 1) {
    c.clearRect(b.x, r.y, b.w, r.h);
    return;
  }
  if (r.drawn) {
    const to = Math.round(b.w * both(q));
    c.clearRect(b.x, r.y, to, r.h);
    if (to < b.w) bar(c, b.x + to, r.y, hair(s), r.h, 0.5 * (1 - q ** 4));
    return;
  }
  const e = out5(q),
    h = Math.max(1, Math.round(r.h * e)),
    y = r.y + ((r.h - h) >> 1);
  c.clearRect(b.x, y, b.w, h);
  if (r.still) return;
  bar(c, b.x, y, b.w, h, (b.bare ? 0.05 : 0.14) * (1 - q));
  if (e < 0.6) bar(c, b.x, r.y + (r.h >> 1), Math.round(b.w * out(cut(q * 5))), hair(s), 0.5 * (1 - e / 0.6));
}
/** A chart loads as time runs: whole candles, never half of one, and on from the newest with the same step to where its prices are written. */
function reach(b: Part, q: number): number {
  let to = b.w * q;
  if (b.candles && q < 1) to = b.candles.end + Math.floor((to - b.candles.end) / b.candles.step) * b.candles.step;
  return Math.min(b.w, Math.round(to));
}
function sweep(c: Pen, s: Stage, b: Part, q: number): void {
  const to = reach(b, q);
  if (to <= 0) return;
  c.clearRect(b.x, b.y, to, b.h);
  if (q >= 1) return;
  const x = b.x + to,
    tail = Math.min(to, Math.round((b.main ? 0.17 : 0.24) * b.w));
  const g = c.createLinearGradient(x - tail, 0, x, 0);
  g.addColorStop(0, ink(0));
  g.addColorStop(1, ink(0.075));
  c.fillStyle = g;
  c.fillRect(x - tail, b.y, tail, b.h);
  if (to < b.w) bar(c, x, b.y, hair(s), b.h, 0.9 * (1 - q ** 8));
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

/** When its edges set out: near the button first. */
const sets = (b: Part): number => 10 + b.far * 170;
/** How far a chart is, and how far a row is, at this millisecond. */
const begins = (b: Part): number => 170 + b.turn * 50,
  swept = (b: Part, ms: number): number => both(part(ms, begins(b), begins(b) + (b.main ? 620 : 430)));
const opened = (b: Part, i: number, ms: number): number => {
  const n = b.rows.length,
    t = begins(b) + (Math.abs(i - b.mid) / Math.max(1, b.mid, n - 1 - b.mid)) * Math.min(400, n * 15);
  return part(ms, t, t + (b.rows[i]!.drawn ? 280 : 170));
};
/** Lines trace every part where it belongs, then all parts load at the same time. */
export const LOADS: Take = {
  ms: 1050,
  front: 120,
  stands: 220,
  paint(c, ms, s) {
    c.clearRect(0, 0, s.w, s.h);
    if (ms >= this.ms) return;
    if (ms < this.front) cover(c, s, out(part(ms, -14, this.front)));
    else {
      shut(c, s, 1 - both(part(ms, 260, 820)));
      // The ground of every box comes up with its edges, so there is a desk before anything is written on it.
      for (const b of s.parts)
        if (!b.bare) {
          c.fillStyle = ink(0.034 * both(part(ms, sets(b) + 40, sets(b) + 240)));
          c.beginPath();
          c.roundRect(b.x, b.y, b.w, b.h, b.round);
          c.fill();
        }
      for (const b of s.parts)
        if (b.swept) sweep(c, s, b, swept(b, ms));
        else b.rows.forEach((r, i) => open(c, s, b, r, opened(b, i, ms)));
    }
    for (const b of s.parts) {
      trace(c, s, b, out(part(ms, sets(b), sets(b) + 220)), 0.4 * (1 - part(ms, 780, this.ms)));
    }
    leaves(c, s, 0.7 * (1 - part(ms, 60, 260)));
  },
  shows(ms, s, x, y) {
    const b = ms < this.stands ? null : s.parts.find((p) => x >= p.x && x < p.x + p.w && y >= p.y && y < p.y + p.h);
    return (
      !!b &&
      (b.swept
        ? x - b.x < reach(b, swept(b, ms))
        : opened(
            b,
            b.rows.findIndex((r) => y < r.y + r.h),
            ms,
          ) > 0.5)
    );
  },
};
/** The way back: calm, a short dark between the two. */
export const BACK: Take = {
  ms: 240,
  front: 110,
  stands: 110,
  paint(c, ms, s) {
    c.clearRect(0, 0, s.w, s.h);
    if (ms < this.ms) cover(c, s, ms < this.front ? both(part(ms, -8, this.front)) : 1 - both(part(ms, this.front, this.ms)));
  },
  shows(ms) {
    return ms >= this.front;
  },
};
/** Nothing stands there to trace yet: Home stays in sight, darker, and one short light goes round the button until the desk is there. */
const DIM = 0.62;
export function waiting(c: Pen, ms: number, s: Stage): void {
  c.clearRect(0, 0, s.w, s.h);
  cover(c, s, DIM * out(part(ms, -14, 160)));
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
