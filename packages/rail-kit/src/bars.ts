/**
 * Code 128, the barcode that tills read. Out comes one character for each bar or gap of the smallest width, "1" for black, without the white
 * space at both ends: whoever draws it leaves at least ten of them free there.
 */

/** Bars and gaps of every sign in turn, by its number. The last one ends the barcode. */
const SIGNS = (
  '212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 ' +
  '221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 ' +
  '231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 ' +
  '314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 ' +
  '111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 ' +
  '114131 311141 411131 211412 211214 211232 2331112'
).split(' ');
const [START_B, START_C, END] = [104, 105, 106];
/** From one set to the other. */
const [TO_C, TO_B] = [99, 100];
/** Longer ones no till reads, and no phone shows them wide enough. */
const LONGEST = 48;

interface Ways {
  readonly b: readonly number[];
  readonly c: readonly number[] | null;
}
/** Null: this text can't be a barcode of this kind, or none that a phone can show. */
export function code128(text: string): string | null {
  if (text === '' || text.length > LONGEST || !/^[ -~]*$/.test(text)) return null;
  // From the end: the shortest way to write the rest, in the set for all signs (B) and in the one for pairs of digits (C).
  let rest: Ways = { b: [], c: [] };
  /** The same for one letter less. */
  let past: Ways | null = null;
  for (let i = text.length - 1; i >= 0; i -= 1) {
    const b: readonly number[] = [text.charCodeAt(i) - 32, ...rest.b];
    const pair = text.slice(i, i + 2);
    const c: readonly number[] | null = past !== null && past.c !== null && /^\d\d$/.test(pair) ? [Number(pair), ...past.c] : null;
    const next: Ways = {
      b: c !== null && c.length + 1 < b.length ? [TO_C, ...c] : b,
      c: c !== null && c.length <= b.length + 1 ? c : [TO_B, ...b],
    };
    [past, rest] = [rest, next];
  }
  const { b, c } = rest;
  const signs = c !== null && c[0] !== TO_B && c.length <= b.length ? [START_C, ...c] : [START_B, ...b];
  const check = signs.reduce((sum, sign, i) => sum + sign * Math.max(i, 1), 0) % 103;
  return [...signs, check, END]
    .map((sign) => [...(SIGNS[sign] ?? '')].map((width, i) => (i % 2 === 0 ? '1' : '0').repeat(Number(width))).join(''))
    .join('');
}
