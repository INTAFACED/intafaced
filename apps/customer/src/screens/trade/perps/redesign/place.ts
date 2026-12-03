import type { CSSProperties } from 'react';

/**
 * Where the redesign opens a chart menu: from its key's start less 8, 6 under it, kept inside the window. `widthRem` is
 * the menu's own width.
 */
export function under(key: Element, widthRem: number): CSSProperties {
  const box = key.getBoundingClientRect();
  const start = getComputedStyle(document.documentElement).direction === 'rtl' ? innerWidth - box.right : box.left;
  return {
    insetInlineStart: `max(0.5rem, min(${start - 8}px, 100vw - ${widthRem}rem - 0.5rem))`,
    insetBlockStart: Math.max(44, Math.min(box.bottom + 6, innerHeight - 140)),
  };
}
