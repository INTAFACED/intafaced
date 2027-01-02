/** Where a drawing stands on the screen, and what lies under a hand there. */
import type { Time } from '../../../../plug.ts';
import type { Run } from '../anchors.ts';
import type { Drawing, Spot } from '../drawings.ts';
import type { Fit } from '../fit.ts';
import type { Profile } from '../profile.ts';

/** Where a spot stands on the screen, and the frame it may fill. */
export interface Paper {
  x(t: Time): number;
  y(p: number): number;
  /** Where the candle that opens then begins, and not its middle. */
  edge(t: Time): number;
  /** What was traded in the time that is drawn. */
  profile(d: Drawing): Profile | null;
  /** The average price since the candle it stands on. Null: no candles from then. */
  vwap(d: Drawing): Run | null;
  /** The line that lies closest to the closes between its two candles. Null: too few, or they aren't here yet. */
  fit(d: Drawing): Fit | null;
  /** Where the middle of a candle stands, and which one stands somewhere. */
  at(place: number): number;
  place(x: number): number;
  left: number;
  right: number;
  top: number;
  bottom: number;
}
export type P = readonly [number, number];
export type Grip = number | 'body';

/** How far a point is from a piece of a line; `on` goes past its second end. */
export function fromLine(px: number, py: number, a: P, b: P, on = false): number {
  const dx = b[0] - a[0],
    dy = b[1] - a[1],
    len = dx * dx + dy * dy;
  let k = len ? ((px - a[0]) * dx + (py - a[1]) * dy) / len : 0;
  k = Math.max(0, on ? k : Math.min(1, k));
  return Math.hypot(px - a[0] - k * dx, py - a[1] - k * dy);
}
/** Where a ray leaves the paper. */
export function beyond(a: P, b: P, s: Paper): P {
  const dx = b[0] - a[0],
    dy = b[1] - a[1];
  if (Math.abs(dx) < 1e-6) return [a[0], dy >= 0 ? s.bottom + 1e4 : s.top - 1e4];
  const x = dx > 0 ? Math.max(s.right, b[0]) : Math.min(s.left, b[0]);
  return [x, a[1] + (dy / dx) * (x - a[0])];
}
export const within = (v: number, one: number, two: number, near: number): boolean =>
  v >= Math.min(one, two) - near && v <= Math.max(one, two) + near;
/** In the box between two corners. */
export const inside = (px: number, py: number, [x0, y0]: P, [x1, y1]: P, near: number): boolean =>
  within(px, x0, x1, near) && within(py, y0, y1, near);

/** With Shift held a line stands level, upright, or halfway between. */
export function evened(dx: number, dy: number): readonly [dx: number, dy: number] {
  const eighth = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)),
    far = Math.max(Math.abs(dx), Math.abs(dy));
  if (eighth % 4 === 0) return [dx, 0];
  if (eighth % 2 === 0) return [0, dy];
  return [Math.sign(dx) * far, Math.sign(dy) * far];
}
/** All of it by what one of its points was moved. */
export const shifted = (at: readonly Spot[], from: Spot, to: Spot, snap: (p: number) => number): Spot[] =>
  at.map(({ t, p }) => ({ t: t + to.t - from.t, p: snap(p + to.p - from.p) }));
