/**
 * The tools that came after the first eleven: what each one looks like, how it is grabbed, how it moves. They are kept as one of the eleven, with their own
 * name beside it (`as` in `drawings.ts`), so an app from before still opens what was drawn with them.
 */
import { type Drawing, type Grip, type P, type Paper, type Shape, type Spot, fromLine } from './drawings.ts';

export type Added = 'extended' | 'hray' | 'vertical' | 'extension' | 'prices' | 'dates' | 'vwap' | 'pitchfork' | 'brush';

const HOUR = 3_600_000;
/** All the spots that are kept of it. One that is set with one press gets a second, or an older app would have half a line. */
export function placed(kind: Shape, at: readonly Spot[]): readonly Spot[] {
  const a = at[0];
  if (!a) return at;
  return kind === 'hray' || kind === 'vwap' ? [a, { t: a.t + HOUR, p: a.p }] : kind === 'vertical' ? [a, { t: a.t, p: a.p * 1.01 }] : at;
}

/** Where the move from the second to the third spot would end if it went as far as the first one did. */
export const EXTENDS: readonly number[] = [0, 0.382, 0.618, 1, 1.272, 1.618, 2, 2.618];
export const extended = ([a, b, c]: readonly Spot[], share: number): number => (c?.p ?? 0) + ((b?.p ?? 0) - (a?.p ?? 0)) * share;
/** From where to where its levels run. */
export const reach = (c: readonly P[]): readonly [number, number] => {
  const from = Math.min((c[1] as P)[0], (c[2] as P)[0]);
  return [from, Math.max(...c.map(([x]) => x), from + 90)];
};

/** The three lines of a pitchfork, each from where it begins: out of the handle through the middle of the two others, and from each of those beside it. */
export function prongs([a, b, e]: readonly [P, P, P]): readonly (readonly [P, P])[] {
  const [dx, dy] = [(b[0] + e[0]) / 2 - a[0], (b[1] + e[1]) / 2 - a[1]];
  return [a, b, e].map((from) => [from, [from[0] + dx, from[1] + dy]] as const);
}

/** Undefined: it is none of these. */
export function gripsTool(
  d: Drawing,
  kind: Shape,
  px: number,
  py: number,
  c: readonly P[],
  s: Paper,
  near: number,
): Grip | null | undefined {
  const [a, b] = c as [P, P],
    within = (v: number, one: number, two: number): boolean => v >= Math.min(one, two) - near && v <= Math.max(one, two) + near,
    on = (yes: boolean): Grip | null => (yes ? 'body' : null);
  switch (kind) {
    case 'extended':
      return on(fromLine(px, py, a, b, true) < near || fromLine(px, py, b, a, true) < near);
    case 'hray':
      return on(Math.abs(py - a[1]) < near && px > a[0] - near);
    case 'vertical':
      return on(Math.abs(px - a[0]) < near);
    case 'prices':
      return on(
        (within(px, a[0], b[0]) && Math.min(Math.abs(py - a[1]), Math.abs(py - b[1])) < near) ||
          (within(py, a[1], b[1]) && Math.abs(px - (a[0] + b[0]) / 2) < near),
      );
    case 'dates':
      return on(
        (within(py, a[1], b[1]) && Math.min(Math.abs(px - a[0]), Math.abs(px - b[0])) < near) ||
          (within(px, a[0], b[0]) && Math.abs(py - (a[1] + b[1]) / 2) < near),
      );
    case 'pitchfork': {
      const e = c[2];
      if (!e) return on(fromLine(px, py, a, b) < near);
      return on(fromLine(px, py, b, e) < near || prongs([a, b, e]).some(([from, to]) => fromLine(px, py, from, to, true) < near));
    }
    case 'extension': {
      const e = c[2];
      if (!e) return on(fromLine(px, py, a, b) < near);
      const [x0, x1] = reach(c);
      return on(
        fromLine(px, py, a, b) < near ||
          fromLine(px, py, b, e) < near ||
          (within(px, x0, x1) && EXTENDS.some((l) => Math.abs(py - s.y(extended(d.at, l))) < near)),
      );
    }
    default:
      return undefined;
  }
}
/** Undefined: it moves as the first ones do. */
export function movedTool(d: Drawing, kind: Shape, grip: Grip, from: Spot, to: Spot, snap: (p: number) => number): Drawing | undefined {
  const a = d.at[0],
    dt = to.t - from.t;
  if (!a) return undefined;
  if (kind === 'vertical') return { ...d, at: placed(kind, [{ t: grip === 'body' ? a.t + dt : to.t, p: a.p }]) };
  if (kind === 'vwap') return { ...d, at: placed(kind, [grip === 'body' ? { t: a.t + dt, p: a.p } : to]) };
  // All of it by the same step, or the whole prices at its two corners would bend it.
  if (kind === 'brush') {
    const by = snap(a.p + to.p - from.p) - a.p;
    return { ...d, at: d.at.map(({ t, p }) => ({ t: t + dt, p: Number((p + by).toPrecision(12)) })) };
  }
  // Its one end is where it begins. The rest of it goes along.
  if (kind === 'hray' && grip !== 'body') return { ...d, at: placed(kind, [{ t: to.t, p: snap(to.p) }]) };
  return undefined;
}
/** With Shift held a line stands level, upright, or halfway between. */
export function evened(dx: number, dy: number): readonly [dx: number, dy: number] {
  const eighth = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)),
    far = Math.max(Math.abs(dx), Math.abs(dy));
  if (eighth % 4 === 0) return [dx, 0];
  if (eighth % 2 === 0) return [0, dy];
  return [Math.sign(dx) * far, Math.sign(dy) * far];
}
