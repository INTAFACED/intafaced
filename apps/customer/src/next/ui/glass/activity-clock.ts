/** Where the trades of a wide day stand on its clock, from midnight to midnight, and where their coins do. Px from the left and the top of the clock. */
import type { Trade } from '../../plug.ts';

/** An area for an amount: the widths and heights of all blocks are on one scale. */
export const block = (v: number, k: number): { width: number; height: number } => {
  const a = Math.sqrt(Math.abs(v) * k);
  return { width: Math.max(3, a * 0.8), height: Math.max(2, a * 1.25) };
};
/** On the full clock a trade is never narrower than its coin, and stands this far from the next one. */
const COIN = 17;
/** The coin itself. */
export const FACE = 15;
export const APART = 5;
export const onClock = (t: Trade, k: number): number => Math.max(block(Number(t.result), k).width, COIN);
/** Whether all of them can stand on a clock this wide, none on top of another. It stops at the first one too many, however many there are. */
export function clockHolds(of: readonly Trade[], k: number, w: number): boolean {
  let end = -APART;
  return of.every((t) => (end += APART + onClock(t, k)) <= w);
}

/** So much room a coin needs beyond the end of a block, or across the line from it. */
const BESIDE = FACE + 6;
/** What is around the blocks of a wide day, from the top of the day to its foot. */
export const AROUND = 60;
/**
 * The one scale of all days, and how far down the line lies on which nothing was won and nothing lost, 0 to 1.
 * `won`, `lost`: the roots of the largest win and the largest loss. `words`: how much of a day's height isn't for amounts.
 * Clocks have coins too. Where all trades of a day fit side by side, these stand across the line from their blocks; where they don't, beyond
 * the ends. So the line moves until both have room, and only where that isn't enough do all amounts stand smaller.
 */
export function scaleOf(
  days: readonly (readonly Trade[])[],
  { wide, tall, words, won, lost, clock }: { wide: number; tall: number; words: number; won: number; lost: number; clock: boolean },
): { k: number; zero: number } {
  const zero = won / (won + lost),
    h = tall - AROUND,
    /** What has to fit above the line and under it: a block of this root, and so many px beyond it. */
    above: [number, number][] = [[won, 0]],
    under: [number, number][] = [[lost, 0]];
  let c = Math.min(Math.max(12, tall - words) / 1.25 / (won + lost), (wide * 0.22) / Math.max(won, lost));
  if (!clock) return { k: c ** 2, zero };
  const tops = days.map((of) => {
    const vs = of.map((t) => Number(t.result)),
      wins = vs.filter((v) => v >= 0),
      losses = vs.filter((v) => v < 0);
    return { of, won: wins.length ? Math.sqrt(Math.max(...wins)) : null, lost: losses.length ? Math.sqrt(-Math.min(...losses)) : null };
  });
  // On a smaller scale another day may fit side by side, and its coins change place. So it is asked again, until no amount gets smaller.
  for (let was = Infinity; c < was;) {
    was = c;
    for (const d of tops) {
      const full = clockHolds(d.of, c ** 2, wide - 24);
      if (d.won !== null) (full ? under : above).push([full ? 0 : d.won, BESIDE]);
      if (d.lost !== null) (full ? above : under).push([full ? 0 : d.lost, BESIDE]);
    }
    for (const [a, x] of above) for (const [u, y] of under) if (a + u) c = Math.min(c, (h - x - y) / 1.25 / (a + u));
  }
  const need = (side: readonly [number, number][]): number => Math.max(...side.map(([root, px]) => root * c * 1.25 + px));
  return { k: c ** 2, zero: Math.max(need(above), Math.min(h - need(under), zero * h)) / h };
}

/** `mid`: its time, where its coin belongs. `front`: the higher, the further in front. */
export interface Mark {
  won: boolean;
  left: number;
  width: number;
  height: number;
  mid: number;
  front: number;
}
/** Those that ended in the same moment part by so many px, and all of them together by no more than twice `ASIDE`. */
const STEP = 2,
  ASIDE = 4,
  /** No mark is thinner. */ LEAST = 2;
/** What a clock on the wall said, 0 to 1. So a day on which the clocks change has its trades at the hours that are written under it. */
const timeOfDay = (at: number): number => {
  const d = new Date(at);
  return (d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds()) / 86_400;
};
/** All of a day's trades at the time each of them ended. They get thinner together as in a drawn crowd, and may lie on one another. */
export function markedAt(of: readonly Trade[], k: number, w: number): Mark[] {
  const size = of.map((t) => block(Number(t.result), k)),
    thin = Math.min(1, w / size.reduce((n, s) => n + s.width, 0)),
    mids = of.map((t) => timeOfDay(t.closedAt) * w),
    byTime = mids.map((_, i) => i).sort((a, b) => mids[a]! - mids[b]!),
    front: number[] = [];
  size
    .map((_, i) => i)
    .sort((a, b) => size[b]!.height - size[a]!.height || a - b)
    .forEach((i, n) => (front[i] = n));
  for (let a = 0, b = 0; a < byTime.length; a = b) {
    const first = mids[byTime[a]!]!;
    while (b < byTime.length && mids[byTime[b]!]! - first < 1) b++;
    const step = Math.min(STEP, (2 * ASIDE) / Math.max(1, b - a - 1));
    for (let i = a; i < b; i++) mids[byTime[i]!]! += (i - a - (b - a - 1) / 2) * step;
  }
  const won = of.map((t) => Number(t.result) >= 0),
    // Of two that are about as large, neither stands on the other: they get thinner where they stand close. In front of a far larger one there is room.
    wide = size.map((s) => s.width * thin);
  byTime.sort((a, b) => mids[a]! - mids[b]!);
  byTime.forEach((i, n) => {
    for (const way of [-1, 1])
      for (let to = n + way, j = byTime[to]; j !== undefined; j = byTime[(to += way)]) {
        const gap = Math.abs(mids[j]! - mids[i]!) - 1;
        if (gap >= wide[i]!) break;
        const alike = size[j]!.height / size[i]!.height;
        if (won[j] === won[i] && alike > 0.5 && alike < 2) wide[i] = gap;
      }
  });
  return of.map((_, i) => {
    const width = Math.max(LEAST, wide[i]!),
      left = Math.max(0, Math.min(w - width, mids[i]! - width / 2));
    return { won: won[i]!, left, width, height: size[i]!.height, mid: left + width / 2, front: front[i]! };
  });
}

/** The upper left corner of a coin. */
export interface Spot {
  x: number;
  y: number;
}
/**
 * The coins that fit, by the place of their trade in the list: none lies on a mark or on another coin. First those whose mark is as wide as
 * a coin, then those that stand right at their own mark, then as many of the others as there is room for.
 * A coin never stands at the end of a far larger mark: it would be read as that one's.
 * `only`: the trades that shine. Then the others have stepped back and are in nobody's way, and one alone always gets its coin.
 */
export function coinsOn(
  marks: readonly Mark[],
  { w, h, line }: { w: number; h: number; line: number },
  only?: { shine(i: number): boolean; stand: ReadonlyMap<number, Spot> },
): Map<number, Spot> {
  const spots = new Map<number, Spot>(),
    /** How far the marks reach from the line, at each px. */ reach = {
      up: new Float64Array(Math.ceil(w) + 1),
      down: new Float64Array(Math.ceil(w) + 1),
    },
    these = marks.map((_, i) => i).filter((i) => !only || only.shine(i));
  for (const i of these) {
    const m = marks[i]!,
      side = m.won ? reach.up : reach.down;
    for (let x = Math.floor(m.left); x < m.left + m.width; x++) side[x] = Math.max(side[x]!, m.height);
    const stands = only?.stand.get(i);
    if (stands) spots.set(i, stands);
  }
  const free = (s: Spot): boolean => {
    if (s.y < 0 || s.y + FACE > h) return false;
    for (const o of spots.values()) if (Math.abs(o.x - s.x) < COIN && Math.abs(o.y - s.y) < COIN) return false;
    return true;
  };
  const place = (i: number, own: boolean): void => {
    if (spots.has(i)) return;
    const m = marks[i]!,
      x = Math.max(0, Math.min(w - FACE, m.mid - FACE / 2)),
      most = (side: Float64Array): number => Math.max(...side.subarray(Math.max(0, Math.floor(x) - 1), Math.ceil(x + FACE) + 1)),
      beside = most(m.won ? reach.up : reach.down),
      across = { x, y: m.won ? line + 6 : line - 6 - FACE },
      beyond = { x, y: m.won ? line - beside - 4 - FACE : line + beside + 4 };
    if (!most(m.won ? reach.down : reach.up) && free(across)) spots.set(i, across);
    else if (beside <= m.height * (own ? 1 : 2) && free(beyond)) spots.set(i, beyond);
    else if (these.length === 1) spots.set(i, { x, y: Math.max(0, Math.min(h - FACE, beyond.y)) });
  };
  const byTime = these.sort((a, b) => marks[a]!.mid - marks[b]!.mid);
  for (const i of byTime.filter((i) => marks[i]!.width >= COIN)) place(i, true);
  for (const own of [true, false]) for (const i of byTime) place(i, own);
  return spots;
}
