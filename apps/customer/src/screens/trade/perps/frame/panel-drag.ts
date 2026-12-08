import { dropBox } from '../desk-settle';
import type { Place } from '../layouts';

/** A panel held by its name: the panel it is over, and where on it it would land. */
export type Drag = { id: string; over: { id: string; to: Place; box: { x: number; y: number; w: number; h: number } } | null };

/** Where a point lands on the panel under it: against a side when it is near one, else in the panel's place. */
export function dropAt(x: number, y: number, moved: string): Drag['over'] {
  const slot = document
    .elementsFromPoint(x, y)
    .map((el) => el.closest<HTMLElement>('.pd-slot'))
    .find((el) => el !== null);
  const id = slot?.dataset.panel;
  if (!slot || !id || id === moved) return null;
  const box = slot.getBoundingClientRect();
  const across = (x - box.left) / box.width;
  const down = (y - box.top) / box.height;
  const rtl = getComputedStyle(slot).direction === 'rtl';
  const near = rtl ? 1 - across : across;
  const sides = [
    ['start', near],
    ['end', 1 - near],
    ['top', down],
    ['bottom', 1 - down],
  ] as const;
  const [side, gap] = sides.reduce((least, one) => (one[1] < least[1] ? one : least));
  const to = gap < 0.25 ? side : 'swap';
  return { id, to, box: dropBox(box, to, rtl) };
}
