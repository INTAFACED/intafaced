/** Whether a figure has room where it stands. It keeps its cents as long as they fit, and one that lost them says so. */
import { useEffect, useMemo, useState } from 'react';
import { round } from '../../base/dec.ts';
import type { Dec } from '../../plug.ts';
import { cash } from '../columns/kit.tsx';

/** How wide a line is, in px: `font` is its weight and size, as in "570 13px". */
export type Ruler = (text: string, font: string) => number;
let pen: CanvasRenderingContext2D | null = null;
const measure: Ruler = (text, font) => {
  pen ??= document.createElement('canvas').getContext('2d');
  if (!pen) return Infinity;
  pen.font = `${font} Glass`;
  return pen.measureText(text).width;
};
/** Letters that arrive late are wider or narrower than those that stood in for them, so everything is measured again. */
export function useRuler(): Ruler {
  const [there, come] = useState(false);
  useEffect(() => {
    let on = true;
    void document.fonts?.load('570 13px Glass').then(() => on && come(true));
    return () => {
      on = false;
    };
  }, []);
  return useMemo<Ruler>(() => (text, font) => measure(text, font), [there]);
}
export interface Figure {
  /** To the cent. */ full: string;
  /** In whole dollars, when the cents have no room. It is only near the amount and is shown with "≈". */ near: string | null;
}
export function figure(of: Dec, room: number, font: string, ruler: Ruler): Figure {
  const full = cash(of, true);
  if (ruler(full, font) <= room) return { full, near: null };
  const whole = cash(round(of, 0, 'half-up'), true).split('.')[0]!;
  // without cents of its own an amount loses nothing
  return full === `${whole}.00` ? { full: whole, near: null } : { full, near: whole };
}
