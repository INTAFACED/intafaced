import type { CSSProperties } from 'react';

/**
 * Where the redesign opens a chart menu: from its key's start less 8, 6 under it, kept inside the window. `widthRem` is
 * the menu's own width. `--lo-room` is the window's height left under the menu's top, which a flyover's height keeps
 * within (chart-menus.css), so a menu opened from a chart low on a phone still ends on the screen and its list scrolls.
 */
export function under(key: Element, widthRem: number): CSSProperties {
  const box = key.getBoundingClientRect();
  const start = getComputedStyle(key).direction === 'rtl' ? innerWidth - box.right : box.left;
  const top = Math.max(44, Math.min(box.bottom + 6, innerHeight - 140));
  return {
    insetInlineStart: `max(0.5rem, min(${start - 8}px, 100vw - ${widthRem}rem - 0.5rem))`,
    insetBlockStart: top,
    ['--lo-room' as string]: `calc(100vh - ${top}px - 0.5rem)`,
  };
}
