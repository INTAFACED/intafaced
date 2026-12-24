/**
 * Where the routes between the places run. Money comes into a place at its name and leaves it at "Can leave now", and every direction has a line of
 * its own, so that no line crosses another. What joins trading and spending runs round the wallet in two lanes. All of it is worked out from where
 * the cards really stand, on whole pixels of the screen, so that a line is as sharp as the screen can show it.
 */
import type { Where } from '../../plug/money.ts';

export type End = Where | 'outside' | 'somebody';
type Pt = readonly [x: number, y: number];
/** Room for words beside a line: between two edges, and the line they stand on. */
export interface Slot {
  x: number;
  w: number;
  y: number;
}
export interface Track {
  id: string;
  from: End;
  to: End;
  /** The line itself, from the ring where it starts to the arrow where it ends. */ d: string;
  start: Pt;
  /** Every arrow, with the way it points. A route to people has one for each of them. */ tips: readonly {
    at: Pt;
    to: 'left' | 'right' | 'up';
    who: string | null;
    d: string;
  }[];
  /** What it costs and takes stands above the line; what is on it, or where it leads, below. */ over: Slot;
  under: Slot;
  /** The other end of a long route, which says above the line where it comes from. */ far: Slot | null;
  upright: boolean;
  /** The next line follows close below, so money on this one is written above it and the figures change sides. */ tight: boolean;
  /** Where its sentence unfolds: beside the wallet, at either end. */ says: readonly {
    side: 'left' | 'right' | 'here';
    x: number;
    y: number;
  }[];
}
export interface Lines {
  w: number;
  h: number;
  /** One line, in whole pixels of this screen. */ hair: number;
  tracks: readonly Track[];
}

/** How far a lane lies from the wallet, how round a corner is, how much of a line the ring and the arrow take, and how far the doors of a card lie apart. */
const LANE = 12,
  ROUND = 7,
  RING = 2.75,
  ARROW = 5.5,
  STEPS = [62, 46] as const;

/** Right angles with round corners, begun after the ring and ended before the arrow. */
function draw(p: readonly Pt[], r = ROUND): string {
  const dir = (a: Pt, b: Pt): Pt => [Math.sign(b[0] - a[0]), Math.sign(b[1] - a[1])],
    n = p.length - 1,
    a = dir(p[0]!, p[1]!),
    z = dir(p[n - 1]!, p[n]!);
  let d = `M${p[0]![0] + a[0] * RING} ${p[0]![1] + a[1] * RING}`;
  for (let i = 1; i < n; i++) {
    const u = dir(p[i - 1]!, p[i]!),
      v = dir(p[i]!, p[i + 1]!),
      [x, y] = p[i]!;
    d += `L${x - u[0] * r} ${y - u[1] * r}A${r} ${r} 0 0 ${u[0] * v[1] - u[1] * v[0] > 0 ? 1 : 0} ${x + v[0] * r} ${y + v[1] * r}`;
  }
  return `${d}L${p[n]![0] - z[0] * ARROW} ${p[n]![1] - z[1] * ARROW}`;
}

/** Reads the cards and lays the lines between them. Null as long as a card is missing. */
export function lay(flow: HTMLElement): Lines | null {
  const f = flow.getBoundingClientRect(),
    z = f.width / (flow.offsetWidth || 1) || 1,
    k = devicePixelRatio * z,
    wide = Math.max(1, Math.round(k * 0.9)),
    half = wide % 2 ? 0.5 : 0;
  // A card that is still rising is measured where it comes to rest.
  const rise = (el: Element): number => {
    const c = el.closest<HTMLElement>('.pane');
    return c ? Number.parseFloat(getComputedStyle(c).translate.split(' ')[1] ?? '0') || 0 : 0;
  };
  const sx = (v: number): number => (Math.round((v + f.x / z) * k - half) + half) / k - f.x / z,
    sy = (v: number): number => (Math.round((v + f.y / z) * k - half) + half) / k - f.y / z;
  const box = (s: string): { l: number; r: number; t: number; b: number } | null => {
    const el = flow.querySelector(s);
    if (!el) return null;
    const b = el.getBoundingClientRect(),
      up = rise(el);
    return { l: (b.x - f.x) / z, r: (b.right - f.x) / z, t: (b.y - f.y) / z - up, b: (b.bottom - f.y) / z - up };
  };
  const mid = (s: string): number | null => {
      const b = box(s);
      return b ? (b.t + b.b) / 2 : null;
    },
    leaves = (s: string): number | null => {
      const b = box(`${s} .v-list`),
        row = flow.querySelector<HTMLElement>(`${s} .v-group.on`);
      return b && row ? b.t + row.offsetHeight / 2 : null;
    };
  const T = box('.vessel.trading'),
    W = box('.vessel.wallet'),
    S = box('.vessel.spending'),
    O = box('.outside'),
    P = box('.people'),
    tIn = mid('.vessel.trading .v-head b'),
    tOut = leaves('.vessel.trading'),
    sIn = mid('.vessel.spending .v-head b'),
    sOut = leaves('.vessel.spending'),
    oOut = mid('.outside b');
  if (!T || !W || !S || !O || !P || tIn === null || tOut === null || sIn === null || sOut === null || oOut === null) return null;
  const rows = [...flow.querySelectorAll<HTMLElement>('.p-one')].map((el) => {
    const b = el.getBoundingClientRect();
    return { who: el.dataset['who'] ?? null, y: sy((b.y + b.height / 2 - f.y) / z - rise(el)) };
  });
  const tl = sx(T.r),
    wl = sx(W.l),
    wr = sx(W.r),
    sl = sx(S.l),
    pl = sx(P.l),
    gap = wl - tl,
    tracks: Track[] = [];
  const ports = (at: number, b: number): [number, number] => {
      const k = Math.min(1, (b - 18 - at) / (STEPS[0] + STEPS[1]));
      return [sy(at + k * STEPS[0]), sy(at + k * (STEPS[0] + STEPS[1]))];
    },
    [t3, t4] = ports(tOut, T.b),
    [s3, s4] = ports(sOut, S.b);
  const one = { x: tl + 6, w: gap - 13 },
    two = { x: wr + 7, w: sl - wr - 14 },
    left = (y: number) => ({ side: 'left' as const, x: W.l + 8, y }),
    right = (y: number) => ({ side: 'right' as const, x: W.r - 8, y });
  const flat = (from: End, to: End, x0: number, x1: number, y0: number, s: { x: number; w: number }, says: Track['says'][number]): void => {
    const y = sy(y0),
      d = draw([
        [x0, y],
        [x1, y],
      ]);
    tracks.push({
      id: `${from}>${to}`,
      from,
      to,
      d,
      start: [x0, y],
      tips: [{ at: [x1, y], to: x1 > x0 ? 'right' : 'left', who: null, d }],
      over: { ...s, y },
      under: { ...s, y },
      far: null,
      upright: false,
      tight: to !== 'wallet',
      says: [says],
    });
  };
  flat('wallet', 'trading', wl, tl, tIn, one, left(tIn));
  flat('trading', 'wallet', tl, wl, tOut, one, left(tOut));
  flat('outside', 'wallet', sx(O.l), wr, oOut, two, right(Math.max(oOut, W.t + 78)));
  {
    // To people: one line, and a switch to each of them.
    const y = rows[0]?.y ?? sy((P.t + P.b) / 2),
      bus = sx(P.l - LANE),
      tips = (rows.length ? rows : [{ who: null, y }]).map((r) => ({
        at: [pl, r.y] as Pt,
        to: 'right' as const,
        who: r.who,
        d:
          Math.abs(r.y - y) < 1
            ? draw([
                [wr, y],
                [pl, y],
              ])
            : draw(
                [
                  [wr, y],
                  [bus, y],
                  [bus, r.y],
                  [pl, r.y],
                ],
                6,
              ),
      }));
    tracks.push({
      id: 'wallet>somebody',
      from: 'wallet',
      to: 'somebody',
      d: tips.map((t) => t.d).join(''),
      start: [wr, y],
      tips,
      over: { ...two, y },
      under: { x: wr + 7, w: bus - wr - 12, y },
      far: null,
      upright: false,
      tight: false,
      says: [right(y)],
    });
  }
  flat('wallet', 'spending', wr, sl, sIn, two, right(sIn));
  flat('spending', 'wallet', sl, wr, sOut, two, right(sOut));
  {
    // Round the wallet: the inner lane goes to spending, the outer one comes back.
    const a = sx(W.l - LANE),
      b = sx(W.l - 2 * LANE),
      c = sx(W.r + LANE),
      e = sx(W.r + 2 * LANE),
      y1 = sy(W.b + LANE),
      y2 = sy(W.b + 2 * LANE),
      there = draw([
        [tl, t3],
        [a, t3],
        [a, y1],
        [c, y1],
        [c, s3],
        [sl, s3],
      ]),
      back = draw([
        [sl, s4],
        [e, s4],
        [e, y2],
        [b, y2],
        [b, t4],
        [tl, t4],
      ]);
    const at = { x: tl + 6, w: a - tl - 10 },
      to = { x: c + 5, w: sl - c - 12 };
    tracks.push({
      id: 'trading>spending',
      from: 'trading',
      to: 'spending',
      d: there,
      start: [tl, t3],
      tips: [{ at: [sl, s3], to: 'right', who: null, d: there }],
      over: { ...at, y: t3 },
      under: { ...at, y: t3 },
      far: { ...two, y: s3 },
      upright: false,
      tight: false,
      says: [left(t3), right(s3)],
    });
    tracks.push({
      id: 'spending>trading',
      from: 'spending',
      to: 'trading',
      d: back,
      start: [sl, s4],
      tips: [{ at: [tl, t4], to: 'left', who: null, d: back }],
      over: { ...to, y: s4 },
      under: { x: e + 4, w: sl - e - 8, y: s4 },
      far: { ...at, y: t4 },
      upright: false,
      tight: false,
      says: [right(s4), left(t4)],
    });
  }
  {
    const x = sx(P.l + 32),
      y0 = sy(S.t),
      y1 = sy(P.b),
      d = draw([
        [x, y0],
        [x, y1],
      ]),
      m = (y0 + y1) / 2,
      s = { x: x + 11, w: P.r - x - 18, y: m };
    tracks.push({
      id: 'spending>somebody',
      from: 'spending',
      to: 'somebody',
      d,
      start: [x, y0],
      tips: [{ at: [x, y1], to: 'up', who: null, d }],
      over: s,
      under: s,
      far: null,
      upright: true,
      tight: false,
      says: [{ side: 'here', x: x + 6, y: m }],
    });
  }
  return { w: f.width / z, h: f.height / z, hair: wide / k, tracks };
}

/** An arrow whose point touches the card. */
export const arrow = ([x, y]: Pt, to: 'left' | 'right' | 'up'): string =>
  to === 'up' ? `M${x} ${y}l-2.75 ${ARROW}h5.5z` : `M${x} ${y}l${to === 'right' ? -ARROW : ARROW} -2.75v5.5z`;
/** The seconds one mark stands for: the finest scale that can still be read on a line of that length. */
export function markOf(seconds: number, length: number): number {
  return [1, 5, 10, 30, 60, 300, 600, 1800, 3600, 21_600, 86_400].find((u) => (length * u) / seconds >= 11) ?? seconds;
}
/** The marks of the time a route takes, on the side of the line where nothing is written over it. */
export function marks(path: SVGPathElement, seconds: number): string {
  const all = path.getTotalLength() + RING + ARROW,
    u = markOf(seconds, all);
  let d = '';
  if (!seconds || !all) return d;
  for (let s = u, i = 1; s < seconds - u * 0.01; s += u, i++) {
    const at = (s / seconds) * all - RING,
      p = path.getPointAtLength(at),
      q = path.getPointAtLength(at + 0.5),
      up = Math.abs(q.y - p.y) > Math.abs(q.x - p.x),
      n = i % 5 === 0 ? 4.5 : 3;
    d += `M${p.x} ${p.y}${up ? `h${n}` : `v${n}`}`;
  }
  return d;
}
/** How far along the line something is whose journey is so far done, 0 to 1. The ring is where it began and the arrow's point where it ends. */
export const along = (path: SVGPathElement, done: number): number => {
  const n = path.getTotalLength();
  return Math.min(n, Math.max(0, done * (n + RING + ARROW) - RING));
};
