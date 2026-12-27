/**
 * Home and the phone before any file of the app is here: what stands in all of their rooms (the mark, the line at the top, the way to each room and to the
 * desk), and on Home the cards that stand there for certain. It is a part of the head script (`first.ts`), so it is short, and `frame.test.ts` and
 * `rooms.css` say where each thing comes from. Nothing in it is of a person.
 */
import { roomOf } from '../base/size';
import { MOVE } from '../ui/first/words';
import type { Who } from './frame';
import sheet from './rooms.css?inline';

/** The four rooms, with the addresses that open them and nothing over them, and their signs (`ui/phone/dock.tsx`, `ui/glass/index.tsx`). */
export const ROOMS = [
  ['Home', 'M3 8.200 9 3l6 5.200V15H3zM7.200 15v-4h3.600v4', '/', '/home'],
  ['Markets', 'M3 13l3.600-4.500 3 2.500L15 4M11.200 4H15v3.800', '/trade'],
  ['Money', 'M3 5.500h12v8.500H3zM3 5.500 12 3v2.500M11.800 9.800h.2', '/money'],
  ['Activity', 'M2.500 9.500h3L7.500 4l3 10 2-4.500h3', '/money/activity'],
] as const;
/** The desk's own small picture (`ui/glass/door-face.tsx`). */
export const PLATES = [
  [7, 0, 24, 18, 0.95],
  [24, 0, 30, 18, 0.5],
  [30, 0, 37, 26, 0.7],
  [0, 0, 7, 18, 0.32],
  [0, 18, 30, 26, 0.42],
] as const;

export const roomAt = (path: string): number => ROOMS.findIndex((one) => (one.slice(2) as string[]).includes(path));
/** The sign of the search (`ui/columns/kit.tsx`). */
export const FIND = 'M7 2.800a4.200 4.200 0 1 0 0 8.400 4.200 4.200 0 0 0 0-8.400zM10.100 10.100l3.400 3.400';
const drawn = (d: string, size = 18): string => `<svg viewBox="0 0 ${size} ${size}"><path d="${d}"/></svg>`;

/** The cards of Home that stand there from the first moment to the last: all of a visitor's, and of somebody's own the one with what they have. */
function cards(phone: boolean, who: Who): string {
  // What somebody has stands there without a card, and only the practice exchange asks a visitor for an address.
  if (phone) return who === null && import.meta.env.VITE_MONEY !== 'real' ? `<b><strong>${MOVE}</strong></b>` : '';
  // What a sheet asks of the window it asks of the browser's own pixels, and how high a card is counts in the page's.
  const w = innerWidth,
    { h } = roomOf();
  // A narrower window has other columns, and a very wide one a dock beside them.
  if (who === undefined || w <= 1240 || w >= 2600) return '';
  if (who !== null) return '<b class="hero"></b>';
  const two = w <= 1560,
    mid = (h - 78) * (innerHeight >= 1300 ? 0.64 : 0.62) - 11,
    rows = Math.min(two ? 2 : 3, mid <= 194 ? 1 : mid <= 297 ? 2 : 3);
  return `<b class="hero"></b><b class="aside"></b><i style="--n:${two ? 2 : 3}">${'<b></b>'.repeat((two ? 2 : 3) * rows)}</i><b class="own"></b>`;
}
function door(): string {
  const d = devicePixelRatio || 1,
    at = (v: number): number => Math.round(v * d) / d,
    gap = Math.max(1, Math.round(d)) / d;
  return `<div class="door"><svg shape-rendering="crispEdges"><g transform="translate(11 13)">${PLATES.map(
    ([x, y, X, Y, o]) =>
      `<rect x="${at(x)}" y="${at(y)}" width="${at(X) - at(x) - gap}" height="${at(Y) - at(y) - gap}" opacity="${o * 0.56}"/>`,
  ).join('')}</g></svg><small>Desk</small></div>`;
}
/** Everything in it is written here: no word of an address or of a person ever comes into it. */
export function rooms(phone: boolean, on: number, who: Who): string {
  const all = ROOMS.map(([name, d], i) => `<p${i === on ? ' class="on"' : ''}>${drawn(d)}<small>${name}</small></p>`).join('');
  return `<style>${sheet}</style><div class="${phone ? 'phone' : 'home'}"><img src="/brand/mark-small.svg" alt=""><nav>${all}</nav><div class="line">${drawn(FIND, 16)}</div>${phone ? '' : door()}<main>${on ? '' : cards(phone, who)}</main></div>`;
}
