import type { Rect } from './layout';

const GAP = 12;
/**
 * Where the line about what just happened stands: at the foot of the lowest chart, in the middle of the desk where that chart reaches it. Candles lose
 * nothing by it, and a list would lose the rows somebody reads and presses. Null: no chart is in sight.
 */
export function saidAt(charts: readonly Rect[], area: { w: number; h: number }): { left: number; bottom: number } | null {
  const middle = area.w / 2,
    off = (r: Rect): number => Math.max(r.x - middle, middle - r.x - r.w, 0);
  const on = [...charts].sort((a, b) => b.y + b.h - a.y - a.h || off(a) - off(b))[0];
  return on ? { left: off(on) ? on.x + on.w / 2 : middle, bottom: area.h - on.y - on.h + GAP } : null;
}
