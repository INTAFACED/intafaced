/** One number as somebody typed it. What a whole line of them means is in `numbers.ts`. */

export function one(typed: string): string {
  // A point pressed twice is one point, and one at the end has nothing behind it yet.
  const t = typed.replace(/([.,])\1+/g, '$1').replace(/[.,]$/, ''),
    signs = t.replace(/\d/g, ''),
    at = Math.max(t.lastIndexOf('.'), t.lastIndexOf(',')),
    w = t.slice(0, at),
    d = t.slice(at + 1),
    last = t[at];
  if (!signs) return t;
  if (signs.length === 1) return last === ',' && /^[1-9]\d{0,2},\d{3}$/.test(t) ? w + d : `${w || '0'}.${d}`;
  if (/^[1-9]\d{0,2}(?:,\d{3})+$|^[1-9]\d{0,2}(?:\.\d{3})+$/.test(t)) return t.replace(/[.,]/g, '');
  return (last === '.' ? /^[1-9]\d{0,2}(?:,\d{3})+$/ : /^[1-9]\d{0,2}(?:\.\d{3})+$/).test(w) ? `${w.replace(/[.,]/g, '')}.${d}` : typed;
}
/** Every number in it with a point for its decimals and nothing between its thousands. Words beside it ("0,01 btc") stay. */
export const plainly = (t: string): string => t.replace(/[\d.,]*\d[\d.,]*|[.,]+/g, one);
