/** The line of the one thing to do wakes up from the side the pointer came from, and goes out towards the side it leaves by. The rest is press.css. */
import { useEffect } from 'react';

/** Matches the exact lead selector in press.css so hovering ordinary buttons never forces a getComputedStyle flush. */
const LEAD =
  ':is(.glass, .ph) :is(button, em):where(.press:not(.quiet, em), .main-do, .m-go, .go:not(.quiet), .ans-go, .m-act, .bright, .risk button:not(.quiet), .item.need:first-child > em, .ttl + .need > em, .c-bar .main, .top > *)';

const side = (e: PointerEvent): void => {
  if (e.pointerType === 'touch' || !(e.target instanceof Element)) return;
  const button = e.target.closest('button');
  if (!button || (e.relatedTarget instanceof Node && button.contains(e.relatedTarget))) return;
  // On a line of a list it is the word at its end that leads.
  for (const el of [button, ...button.querySelectorAll<HTMLElement>(':scope > em')]) {
    if (!el.matches(LEAD)) continue;
    const at = el.getBoundingClientRect(),
      part = (v: number, from: number, size: number): string => `${Math.round(Math.max(0, Math.min(1, (v - from) / (size || 1))) * 100)}%`;
    el.style.setProperty('--x', part(e.clientX, at.left, at.width));
    el.style.setProperty('--y', part(e.clientY, at.top, at.height));
  }
};
let rooms = 0;
export function useWake(): void {
  useEffect(() => {
    const how = { capture: true, passive: true } as const;
    if (rooms++ === 0) for (const kind of ['pointerover', 'pointerout'] as const) document.addEventListener(kind, side, how);
    return () => {
      if (--rooms === 0) for (const kind of ['pointerover', 'pointerout'] as const) document.removeEventListener(kind, side, how);
    };
  }, []);
}
