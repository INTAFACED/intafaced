import { sharpOf } from '../../../base/size.ts';
import type { Rect } from './layout.ts';

/** Every edge on a whole pixel of the screen: a box is as sharp at 84 % as at 100. */
export function place(el: HTMLElement, r: Rect): void {
  const sharp = sharpOf(el.ownerDocument.defaultView ?? window),
    on = (v: number): number => Math.round(v * sharp) / sharp,
    x = on(r.x),
    y = on(r.y);
  el.style.left = `${x}px`;
  el.style.top = `${y}px`;
  el.style.width = `${on(r.x + r.w) - x}px`;
  el.style.height = `${on(r.y + r.h) - y}px`;
}
