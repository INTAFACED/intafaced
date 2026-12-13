import type { CSSProperties } from 'react';
import { OBSCURED_BOTTOM_VAR } from '@intafaced/ui/a11y';

export function under(key: Element, widthRem: number): CSSProperties {
  const box = key.getBoundingClientRect();
  const start = getComputedStyle(key).direction === 'rtl' ? innerWidth - box.right : box.left;
  const foot = parseFloat(document.documentElement.style.getPropertyValue(OBSCURED_BOTTOM_VAR)) || 0;
  const top = Math.max(44, Math.min(box.bottom + 6, innerHeight - foot - 180));
  return {
    insetInlineStart: `max(0.4375rem, min(${start - 8}px, 100vw - ${widthRem}rem - 0.4375rem))`,
    insetBlockStart: top,
    ['--lo-room' as string]: `calc(100vh - ${top + foot}px - 0.4375rem)`,
  };
}
