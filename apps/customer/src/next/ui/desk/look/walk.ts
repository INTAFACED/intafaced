import type { KeyboardEvent, MouseEvent } from 'react';
import { boxOf } from '../../../base/size';
const WAYS: Record<string, readonly [number, number]> = { ArrowDown: [0, 1], ArrowUp: [0, -1], ArrowRight: [1, 0], ArrowLeft: [-1, 0] };
/** In every panel that opens under a button the arrows go to the nearest thing in that direction, in a list as in a grid. */
export function walk(e: KeyboardEvent, panel: HTMLElement) {
  const d = WAYS[e.key],
    at = e.target as HTMLElement;
  if (
    !d ||
    e.defaultPrevented ||
    e.altKey ||
    e.metaKey ||
    e.ctrlKey ||
    (at.matches('input,select') && (d[0] || at.matches('[type=range],select')))
  )
    return;
  e.preventDefault();
  e.stopPropagation();
  const a = boxOf(at),
    far = (el: Element) => {
      const b = boxOf(el),
        x = b.x + b.width / 2 - a.x - a.width / 2,
        y = b.y + b.height / 2 - a.y - a.height / 2,
        on = x * d[0] + y * d[1];
      return on < 4 ? Infinity : on + Math.abs(d[0] ? y : x) * (d[0] ? 4 : 0.35);
    };
  const to = [...panel.querySelectorAll<HTMLElement>('button:not(:disabled),input')]
    .map((el) => ({ el, n: far(el) }))
    .sort((x, y) => x.n - y.n)[0];
  if (to && to.n < Infinity) to.el.focus();
}
/** A row that lights up under the pointer answers a press anywhere on it, as its name does. */
export function pressRow(e: MouseEvent) {
  const at = e.target as Element,
    row = at.closest('tbody tr');
  // A window that a row opened stands inside it: a press in there means the window.
  if (!row || row.contains(at.closest('button,input,a,select,textarea,dialog')) || at.ownerDocument.getSelection()?.toString()) return;
  row.querySelector<HTMLElement>('td:first-child button')?.click();
}
