import type { Candle } from '../../../../data/types';
import { chartValue } from '../../../../shared/chart-value';

export interface Extreme {
  index: number;
  price: string;
}

export function extremesIn(bars: readonly Candle[], first: number, last: number): { high: Extreme; low: Extreme } | null {
  const from = Math.max(0, first);
  const to = Math.min(bars.length - 1, last);
  if (from > to) return null;
  let [high, low] = [from, from];
  for (let index = from + 1; index <= to; index += 1) {
    if (chartValue(bars[index]!.h) > chartValue(bars[high]!.h)) high = index;
    if (chartValue(bars[index]!.l) < chartValue(bars[low]!.l)) low = index;
  }
  return { high: { index: high, price: bars[high]!.h }, low: { index: low, price: bars[low]!.l } };
}

const EXTREME_LINE_PX = 16;
const GAP_PX = 4;

export function markOf(x: number, textWidth: number, plotWidth: number): { from: number; to: number; text: number } {
  const roomy = x + EXTREME_LINE_PX + GAP_PX + textWidth < plotWidth;
  const side = roomy ? 1 : -1;
  const to = x + side * EXTREME_LINE_PX;
  return { from: x + side * 2, to, text: roomy ? to + GAP_PX : to - GAP_PX - textWidth };
}

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export const isUnderAny = (box: Box, tags: readonly Box[]): boolean =>
  tags.some((tag) => box.left < tag.right && tag.left < box.right && box.top < tag.bottom && tag.top < box.bottom);

const CALLOUT_LINE_PX = 12;
const SHIFTS_PX = [0, 4, 8, 12, -4, -8, -12] as const;

export interface Callout {
  from: number;
  to: number;
  text: number;
  y: number;
  box: Box;
}

export function calloutOf(
  at: { x: number; y: number; outwards: 1 | -1 },
  words: { wide: number; tall: number },
  plotWidth: number,
  isFree: (box: Box) => boolean,
): Callout | null {
  for (const side of [1, -1] as const) {
    const to = at.x + side * CALLOUT_LINE_PX;
    const text = side === 1 ? to + GAP_PX : to - GAP_PX - words.wide;
    if (text < 0 || text + words.wide > plotWidth) continue;
    for (const shift of SHIFTS_PX) {
      const y = at.y + shift * at.outwards;
      const box = { left: text, right: text + words.wide, top: y - words.tall / 2, bottom: y + words.tall / 2 };
      if (box.top >= 0 && isFree(box)) return { from: at.x + side, to, text, y, box };
    }
  }
  return null;
}
