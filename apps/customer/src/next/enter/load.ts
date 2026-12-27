/**
 * The way into the desk: it loads where it stands. Nothing flies and nothing zooms. The running desk lies under one canvas; the canvas turns black over
 * Home, hairlines trace the desk's own boxes on it, and then it is erased: the lists row by row, the book from its price outwards, the charts candle by
 * candle as time runs. So what appears is always the desk itself, never a picture of it.
 *
 * Here is only where things stand (`measure`) and what the canvas shows at one moment (`paint`), in the screen's own dots. `paint` keeps nothing between
 * two calls: it can stop anywhere, run backwards and be photographed. Who starts it and when the two screens change places: desk-way.ts.
 *
 * The way back is the same thing backwards (`BACK`): Home already stands there, and the desk over it goes box by box. The charts run back in time, the book
 * closes onto its price, the lists go row by row, and the lines that once set out from the button run home into it.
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
  /** Only on the way back: what still stands of the desk. */ stands?(ms: number, s: Stage): Place[];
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
/** The boxes as the page has them now, with the line that stands over the desk of a replay; null while there is no desk yet. `z`: how large the frame stands in the window, `dpr`: the dots of a point, `W` and `H`: the window in dots. */
export function measure(doc: Document | null | undefined, z: number, dpr: number, W: number, H: number, at: Place): Stage | null {
  const boxes = [...(doc?.querySelectorAll<HTMLElement>('.summit :is(.topbar,.foot,.box:not([hidden])),.rp-desk-quiet') ?? [])];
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
    const kind = e.dataset.box?.replace(/\d+$/, '') ?? (e.matches('.foot') ? 'foot' : 'topbar'),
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
      mid: kind === 'book' ? midOf(panel, k, y, low - y) : 0,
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
/** Where the price stands in the book, from the top of its box. A box that shows no price now closes like a list. */
function midOf(panel: Element, k: number, y: number, h: number): number {
  const r = panel.querySelector('.ladder .mid')?.getBoundingClientRect(),
    at = r?.height ? Math.round((r.top + r.height / 2) * k) - y : 0;
  return at > 0 && at < h ? at : 0;
}
/** Where a chart has drawn its candles: it says so on its canvas (ui/desk/chart/stage.ts). */
export interface Drawn extends HTMLCanvasElement {
  candles?: { /** The middle of the newest one. */ last: number; step: number; /** How far down the price now stands. */ price?: number };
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
  hair = (s: Stage): number => Math.max(1, Math.floor(s.k / 1.4));
const bar = (c: Pen, x: number, y: number, w: number, h: number, a: number): void => {
  if (a > 0.003 && w > 0 && h > 0) {
    c.fillStyle = ink(a);
    c.fillRect(x, y, w, h);
  }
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
/** The way back, in ms: when each thing begins and ends. The panes go one after another, the farthest from the button first; then the lines run home into it. */
const HOMEWARD = {
  ms: 420,
  lines: [0, 50],
  panes: [0, 290],
  pane: 150,
  chart: 200,
  run: [110, 390],
  arrives: [270, 330, 420],
  under: [0, 330],
} as const;
/** How dark Home is while the desk still lies over most of it, so that two screens never speak at once. */
const UNDER = 0.62;
/** What still stands of one box, 1 to 0. */
const goes = (b: Part, far: number, ms: number): number => {
  const takes = b.main ? HOMEWARD.chart : HOMEWARD.pane,
    start = HOMEWARD.panes[0] + (1 - b.far / far) * (HOMEWARD.panes[1] - HOMEWARD.panes[0] - takes);
  return 1 - part(ms, start, start + takes) ** 1.6;
};
/**
 * That, on whole dots: whole candles and whole rows, never half of one. All of it sinks towards the button, at the bottom left: a chart runs back in time, a
 * list goes from its top, the bars from their right end. Only the book closes from both sides, onto its price.
 */
function left(b: Part, q: number, s: Stage): Place {
  if (q >= 1) return b;
  if (b.swept || b.bare) return { ...b, w: reach(b, q) };
  if (b.mid) {
    const up = Math.round(b.mid * q);
    return { ...b, y: b.y + b.mid - up, h: up + Math.round((b.h - b.mid) * q) };
  }
  const row = 20 * s.k,
    h = Math.min(b.h, Math.round(Math.round((b.h * q) / row) * row));
  return { ...b, y: b.y + b.h - h, h };
}
/** A box and the seam around it, so that the whole desk is covered while nothing has gone yet. An edge that already moves takes no seam along. */
function seamed(b: Part, now: Place, s: Stage): Place {
  const seam = Math.ceil(4 * s.k),
    low = now.y + now.h,
    r = now.x + now.w;
  const x = now.x <= 2 * seam ? 0 : now.x - seam,
    y = now.y > b.y ? now.y : now.y <= 2 * seam ? 0 : now.y - seam,
    right = now.w < b.w ? r : r >= s.w - 2 * seam ? s.w : r + seam,
    foot = low < b.y + b.h ? low : low >= s.h - 2 * seam ? s.h : low + seam;
  return { x, y, w: right - x, h: foot - y };
}
/**
 * The way of a line from the button to the foot of a box at its left, only ever along seams of the desk, so it never crosses what somebody reads. `under` is
 * the box the button stands on: what lies above it comes round its left side and along its top, everything else along the foot of the desk.
 */
function seams(s: Stage, b: Part, under: Part, h: number): readonly (readonly [number, number])[] {
  const { door } = s,
    [x, Y] = [b.x + h, b.y + b.h - h],
    side = door.y + Math.round(door.h / 2) + h,
    roof = under.y - h,
    floor = under.y + under.h - h;
  if (b.y + b.h <= under.y + h)
    return [
      [door.x, side],
      [under.x + h, side],
      [under.x + h, roof],
      [x, roof],
      [x, Y],
    ];
  return [
    [door.x + door.w, floor],
    [x, floor],
    [x, Y],
  ];
}
/** The outline of a box and its way into the button: `q` of it is left, and what is left always ends in the button. */
function homeward(c: Pen, s: Stage, b: Part, under: Part, q: number, a: number): void {
  if (b.bare || q <= 0 || a <= 0.003) return;
  const t = hair(s),
    h = t / 2,
    [x, y, X, Y] = [b.x + h, b.y + h, b.x + b.w - h, b.y + b.h - h],
    r = Math.max(0, Math.min(b.round - h, b.w / 2, b.h / 2)),
    { door } = s,
    side = door.y + Math.round(door.h / 2) + h;
  c.lineWidth = t;
  c.lineCap = 'butt';
  for (const up of [true, false]) {
    // The box under the button begins at the button itself; every other one at the end of its way there.
    const way: (readonly [number, number])[] =
      b !== under
        ? [...seams(s, b, under, h)]
        : up
          ? [
              [door.x, side],
              [x, side],
            ]
          : [[door.x + door.w, Y]];
    const p = new Path2D();
    way.forEach(([px, py], i) => (i ? p.lineTo(px, py) : p.moveTo(px, py)));
    if (up) {
      p.lineTo(x, y + r);
      p.arc(x + r, y + r, r, Math.PI, Math.PI * 1.5);
      p.lineTo(X - r, y);
    } else {
      p.lineTo(X - r, Y);
      p.arc(X - r, Y - r, r, Math.PI / 2, 0, true);
      p.lineTo(X, y + r);
    }
    const long =
      way.reduce((sum, [px, py], i) => (i ? sum + Math.abs(px - way[i - 1]![0]) + Math.abs(py - way[i - 1]![1]) : 0), 0) + b.w + b.h;
    c.strokeStyle = ink(a);
    c.setLineDash(q < 1 ? [long * q, long * 2] : []);
    c.lineDashOffset = 0;
    c.stroke(p);
    if (q < 1) {
      const tip = Math.min(long * q, 46 * s.k);
      c.strokeStyle = ink(0.6 * (1 - q ** 6));
      c.setLineDash([tip, long * 2]);
      c.lineDashOffset = tip - long * q;
      c.stroke(p);
    }
  }
  c.setLineDash([]);
  c.lineDashOffset = 0;
}
/** The box the button stands on: the lowest one at the left. */
const underDoor = (s: Stage): Part => s.parts.filter((b) => !b.bare).reduce((a, b) => (b.y + b.h - b.x > a.y + a.h - a.x ? b : a));
const farthest = (s: Stage): number => Math.max(0.01, ...s.parts.map((b) => b.far));
/** The way back: Home stands behind the desk from the first picture on. Whoever has seen it gets the same thing in a fifth of the time (`desk-way.ts`). */
export const BACK: Take = {
  ms: HOMEWARD.ms,
  front: 0,
  paint(c, ms, s) {
    c.clearRect(0, 0, s.w, s.h);
    if (ms >= this.ms) return;
    const { lines, run, arrives, under } = HOMEWARD,
      dark = UNDER * (1 - out(part(ms, under[0], under[1])));
    if (dark > 0.003) {
      c.fillStyle = `rgba(5,6,6,${dark})`;
      c.fillRect(0, 0, s.w, s.h);
      for (const r of [...this.stands!(ms, s), s.door]) c.clearRect(r.x, r.y, r.w, r.h);
    }
    const alpha = 0.24 * part(ms, lines[0], lines[1]),
      beneath = underDoor(s),
      q = 1 - (1 - (1 - part(ms, run[0], run[1])) ** 3.4),
      far = farthest(s);
    for (const b of s.parts) {
      homeward(c, s, b, beneath, q, alpha);
      const stands = goes(b, far, ms);
      // The edge of a chart that runs back is where time stands now.
      if (b.swept && stands < 1 && stands > 0) bar(c, b.x + left(b, stands, s).w, b.y, hair(s), b.h, 0.6 * part(stands, 0, 0.2));
    }
    leaves(c, s, 0.55 * part(ms, arrives[0], arrives[1]) * (1 - part(ms, arrives[1], arrives[2])));
  },
  stands(ms, s) {
    const far = farthest(s);
    return s.parts.flatMap((b) => {
      const now = left(b, goes(b, far, ms), s);
      return now.w > 0 && now.h > 0 ? [seamed(b, now, s)] : [];
    });
  },
  shows(ms, s, x, y) {
    return !this.stands!(ms, s).some((r) => x * s.k >= r.x && x * s.k < r.x + r.w && y * s.k >= r.y && y * s.k < r.y + r.h);
  },
};
/** Nothing stands there to trace yet: never black out the screen — keep only a calm light moving round the Door edge. */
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
