/**
 * Where the routes between the places run. The wallet stands in the middle of its column: what comes from outside falls into it, what goes to somebody
 * leaves below it, and trading lies across the gap, with a line of its own for every direction. Spending is reached down the gap, in two lanes beside
 * the cards, and only while somebody has that card. All of it is worked out from where the cards really stand, on whole pixels of the screen, so a line is as sharp as the screen can show it.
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
    to: 'left' | 'right' | 'up' | 'down';
    who: string | null;
    d: string;
  }[];
  /** What it costs and takes stands above the line; what is on it, or where it leads, below. */ over: Slot;
  under: Slot;
  upright: boolean;
  /** Its time stands below the line and not beside its cost, where the gap is too narrow for both. */ stacked?: true;
  /** The next line follows close below, so money on this one is written above it and the figures change sides. */ tight: boolean;
  /** Where its sentence unfolds: over a line of the wallet, or beside the route itself. */ says: {
    side: 'left' | 'here';
    x: number;
    y: number;
  };
}
export interface Lines {
  w: number;
  h: number;
  /** One line, in whole pixels of this screen. */ hair: number;
  tracks: readonly Track[];
}

/** How far a lane lies from the wallet, how round a corner is, and how much of a line the ring and the arrow take. */
const LANE = 12,
  ROUND = 7,
  RING = 2.75,
  ARROW = 5.5,
  /** "$1.00 10 s" in one line. */ WORDS = 58;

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

/** Reads the cards and lays the lines between them. Null as long as a card is missing that everybody has. */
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
  const T = box('.vessel.trading'),
    W = box('.vessel.wallet'),
    S = box('.vessel.spending'),
    O = box('.outside'),
    P = box('.people');
  if (!T || !W || !O || !P) return null;
  const tl = sx(T.r),
    wl = sx(W.l),
    gap = wl - tl,
    tracks: Track[] = [],
    base = { upright: false, tight: false } as const,
    side = { x: tl + 6, w: gap - 13 },
    /** Between the two lanes that go down to spending and the trading account. */ lanes = {
      x: tl + 6,
      w: Math.max(0, gap - 2 * LANE - 10),
    },
    /** Under the wallet's name, where its first line stands. */ first = W.t + 78,
    says = (y: number): Track['says'] => ({ side: 'left', x: W.l + 8, y });
  const put = (from: End, to: End, way: readonly Pt[], more: Omit<Track, 'id' | 'from' | 'to' | 'd' | 'start' | 'tips'>): void => {
    const d = draw(way),
      [x, y] = way.at(-1)!,
      [x0, y0] = way.at(-2)!;
    tracks.push({
      id: `${from}>${to}`,
      from,
      to,
      d,
      start: way[0]!,
      tips: [{ at: [x, y], to: x > x0 ? 'right' : x < x0 ? 'left' : y > y0 ? 'down' : 'up', who: null, d }],
      ...more,
    });
  };
  // Trading can end above the other cards. Turn down the gap in separate lanes instead of starting at the coins below it.
  const across = (from: End, to: End, y: number, bottom: number, offset: number): void => {
    const bend = y > T.b - bottom,
      start = bend ? sy(Math.min(T.b - bottom, y - 2 * ROUND)) : y,
      lane = sx(T.r + offset),
      // The two lanes to spending pass beside what goes to somebody, so its words end before them.
      slot = to === 'somebody' ? { ...toPeople, y } : bend ? { x: lane + 4, w: wl - lane - 9, y } : { ...side, y },
      way: Pt[] = [[tl, start]];
    if (bend) way.push([lane, start], [lane, y]);
    way.push([wl, y]);
    const back = to === 'trading';
    put(from, to, back ? way.reverse() : way, {
      ...base,
      ...(slot.w < WORDS && to === 'somebody' ? { stacked: true } : {}),
      over: slot,
      under: slot,
      tight: back,
      says: says(first),
    });
  };
  // A wallet that is hardly more than its heading has the two close together: the upper one moves up, so that each keeps a line of words.
  const second = Math.min(W.t + 75, W.b - 34);
  across('wallet', 'trading', sy(Math.min(W.t + 29, second - 14)), 50, 30);
  across('trading', 'wallet', sy(second), 24, 20);
  const past = sy(Math.min((P.t + P.b) / 2, P.t + 58)),
    toPeople = past > T.b - 10 ? { x: sx(T.r + 10) + 4, w: wl - 2 * LANE - sx(T.r + 10) - 8 } : lanes;
  across('trading', 'somebody', past, 10, 10);
  // Down the column, from card to card.
  const x = sx(W.l + 34),
    drop = (from: End, to: End, a: number, b: number): void => {
      const s = { x: x + 11, w: W.r - x - 18, y: (a + b) / 2 };
      put(
        from,
        to,
        [
          [x, sy(a)],
          [x, sy(b)],
        ],
        { upright: true, tight: false, over: s, under: s, says: { side: 'here', x: x + 6, y: s.y } },
      );
    };
  drop('outside', 'wallet', O.b, W.t);
  drop('wallet', 'somebody', W.b, P.t);
  const laid = { w: f.width / z, h: f.height / z, hair: wide / k, tracks };
  // Whose dollars all lie in their own wallet has no such card, and every other line stays.
  if (!S) return laid;
  drop('spending', 'somebody', S.t, P.b);
  // Beside the column, down to spending: the inner lane goes there, the outer one comes back, and trading has its two lines below them.
  const sl = sx(S.l),
    a = sx(W.l - LANE),
    b = sx(W.l - 2 * LANE),
    h = S.b - S.t,
    at = (part: number): number => sy(S.t + h * part),
    // what trading sends to somebody has its words across the gap as well, so these stand below that line and above the next
    // In a low window that card is no more than its heading: this is where their words begin right below what stands on its line
    down = Math.max((W.b + S.t) / 2, (past + S.t) / 2, past + (toPeople.w < WORDS ? 40 : 21)),
    // And where that card is only its heading, two lines of them don't fit above what trading sends to it. The way there then says its figures
    // by the wallet, where it begins, and only the way back says them here. A single pixel in common is air between the letters
    low = at(0.56) - down < 34,
    there = low ? { ...toPeople, y: (W.b + past) / 2 - 15 } : { ...lanes, y: down - 6 },
    back = { ...lanes, y: low ? (past + at(0.56)) / 2 + 10.5 : down + 22 };
  put(
    'wallet',
    'spending',
    [
      [wl, sy(W.b - 10)],
      [a, sy(W.b - 10)],
      [a, at(0.12)],
      [sl, at(0.12)],
    ],
    { ...base, over: there, under: there, tight: true, says: says(first) },
  );
  put(
    'spending',
    'wallet',
    [
      [sl, at(0.3)],
      [b, at(0.3)],
      [b, sy(W.b - 22)],
      [wl, sy(W.b - 22)],
    ],
    { ...base, over: back, under: back, says: says(first) },
  );
  put(
    'trading',
    'spending',
    [
      [tl, at(0.56)],
      [sl, at(0.56)],
    ],
    { ...base, over: { ...side, y: at(0.56) }, under: { ...side, y: at(0.56) }, tight: true, says: says(S.t + h * 0.56) },
  );
  put(
    'spending',
    'trading',
    [
      [sl, at(0.86)],
      [tl, at(0.86)],
    ],
    { ...base, over: { ...side, y: at(0.86) }, under: { ...side, y: at(0.86) }, says: says(S.t + h * 0.86) },
  );
  return laid;
}

/** An arrow whose point touches the card. */
export const arrow = ([x, y]: Pt, to: Track['tips'][number]['to']): string =>
  to === 'up' || to === 'down'
    ? `M${x} ${y}l-2.75 ${to === 'up' ? ARROW : -ARROW}h5.5z`
    : `M${x} ${y}l${to === 'right' ? -ARROW : ARROW} -2.75v5.5z`;
/** The seconds one mark stands for: the finest scale that can still be read on a line of that length. */
export function markOf(seconds: number, length: number): number {
  return [1, 5, 10, 30, 60, 300, 600, 1800, 3600, 21_600, 86_400].find((u) => (length * u) / seconds >= 11) ?? seconds;
}
/** The marks of the time a route takes, on the side of the line where nothing is written over it. */
export function marks(path: SVGPathElement, seconds: number): string {
  const all = path.getTotalLength() + RING + ARROW,
    u = markOf(seconds, all);
  let d = '';
  // Below zero when this computer's clock is ahead of the exchange by more than the trip takes. Counting up from there never ends.
  if (!(seconds > 0) || !all) return d;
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
