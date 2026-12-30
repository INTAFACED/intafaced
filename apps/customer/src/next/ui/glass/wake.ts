/** Follow the pointer on the primary action alone. A moving chart or a scroll never needs a layout read. */
import { useEffect } from 'react';
// The desk, Home and the door share this module. CSS @imports would inline the same button rules into both desktop sheets.
import './primary.css';

/** Matches primary.css so hovering ordinary buttons never forces a getComputedStyle flush. */
const LEAD =
  ':is(.glass, .ph) :is(button, em):where(.press:not(.quiet, em), .main-do, .m-go, .go:not(.quiet), .ans-go, .m-act, .bright, .risk button:not(.quiet), .item.need:first-child > em, .ttl + .need > em, .c-bar .main, .top > *, .hold, .hold-it), .summit button.primary:not(.long, .short)';

const side = (e: PointerEvent): void => {
  if (e.pointerType === 'touch' || !(e.target instanceof Element)) return;
  const button = e.target.closest('button');
  if (!button || (e.relatedTarget instanceof Node && button.contains(e.relatedTarget))) return;
  // On a line of a list it is the word at its end that leads.
  for (const el of [button, ...button.querySelectorAll<HTMLElement>(':scope > em')]) {
    if (!el.matches(LEAD)) continue;
    if (e.type === 'pointerover') button.addEventListener('pointermove', side, { passive: true });
    if (e.type === 'pointerout') button.removeEventListener('pointermove', side);
    const at = el.getBoundingClientRect(),
      part = (v: number, from: number, size: number): string => `${Math.round(Math.max(0, Math.min(1, (v - from) / (size || 1))) * 100)}%`;
    el.style.setProperty('--light-x', part(e.clientX, at.left, at.width));
    el.style.setProperty('--light-y', part(e.clientY, at.top, at.height));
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
