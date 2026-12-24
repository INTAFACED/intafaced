/**
 * One way to read a typed number, in every field outside the desk and in every sentence. Half the world writes 20,50 and the other half 1,000: "20,50"
 * is twenty and a half, "1,000" and "1.234,56" are what they look like, and "0,125" is an eighth. What can't be read clearly ("1.2.3", "12.34,5") stays as
 * it was typed and is no number: a comma or a point too many never makes an amount larger.
 */
function one(typed: string): string {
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
/** The same in a sentence. There a number begins and ends with a digit, so that "btc falls below 44k, close half" keeps its comma. */
export const numbersIn = (t: string): string => t.replace(/\d[\d.,]*\d|(?<=^|[\s$])[.,]\d+/g, one);
