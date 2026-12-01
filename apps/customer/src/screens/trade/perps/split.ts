/**
 * The new perp desk's resizable borders: two shares (fr) either side of a border, moved by a drag or an arrow key, never
 * letting either side fall under its floor. Pure, so the arithmetic is tested without a browser.
 */
export type Shares = readonly [number, number];

/** The smallest share either side keeps, as a fraction of the two together. */
export const FLOOR = 0.12;
/** One arrow key's step, as a fraction of the two together. */
export const STEP = 0.02;

/**
 * The shares after the border moved `delta` CSS pixels toward the end side (right, or down), in a track of `size` pixels.
 * Zero or no size leaves them unchanged.
 */
export function moved(shares: Shares, delta: number, size: number): Shares {
  if (!(size > 0) || !Number.isFinite(delta)) return shares;
  const total = shares[0] + shares[1];
  const first = Math.min(1 - FLOOR, Math.max(FLOOR, shares[0] / total + delta / size));
  return [round(first * total), round((1 - first) * total)];
}

/** The shares after one arrow key: `dir` 1 toward the end side, -1 toward the start. */
export function stepped(shares: Shares, dir: 1 | -1): Shares {
  return moved(shares, dir * STEP, 1);
}

const round = (x: number) => Math.round(x * 1000) / 1000;
