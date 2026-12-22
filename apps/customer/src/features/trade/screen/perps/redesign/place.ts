import type { CSSProperties } from 'react';
import { OBSCURED_BOTTOM_VAR } from '@intafaced/ui/a11y';

const WHOLE_MENU_PX = 420;

export function under(key: Element, widthRem: number): CSSProperties {
  const box = key.getBoundingClientRect();
  const start = getComputedStyle(key).direction === 'rtl' ? innerWidth - box.right : box.left;
  const foot = parseFloat(document.documentElement.style.getPropertyValue(OBSCURED_BOTTOM_VAR)) || 0;
  const across = `max(0.4375rem, min(${start - 8}px, 100vw - ${widthRem}rem - 0.4375rem))`;
  const beneath = innerHeight - foot - box.bottom - 6;
  if (beneath < WHOLE_MENU_PX && box.top > innerHeight / 2)
    return {
      insetInlineStart: across,
      insetBlockStart: 'auto',
      insetBlockEnd: innerHeight - box.top + 6,
      ['--lo-room' as string]: `calc(${box.top}px - 0.8125rem)`,
    };
  const top = Math.max(44, Math.min(box.bottom + 6, innerHeight - foot - 180));
  return {
    insetInlineStart: across,
    insetBlockStart: top,
    ['--lo-room' as string]: `calc(100vh - ${top + foot}px - 0.4375rem)`,
  };
}
