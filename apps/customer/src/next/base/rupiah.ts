import type { Dec } from '../plug.ts';
import { noLess } from './cents.ts';
import { div } from './dec.ts';
import { money } from './format.ts';

/** "Rp 45,000". Whole rupiah: nobody prices in hundredths of one. */
export const rupiah = (whole: string): string => 'Rp ' + money(whole, { places: 0 });
/** What so many rupiah cost in dollars, rounded up to the next cent. The service works out the same and refuses any other. */
export const inDollars = (whole: string, perDollar: string): Dec => noLess(div(whole, perDollar, 'ceil'));
/** "45rb" and "1,5jt", as prices are written there. A mark with three digits behind it stands between thousands, and "1.500rb" could be either, so it is none. */
const SHORT = /^(0|[1-9]\d{0,8})(?:[.,](\d{1,2}))?\s*(?:(rb|ribu|k)|jt|juta)$/i;
/** "45000", "45.000", "45,000" and "45rb", as people in Indonesia and elsewhere write it. Null: anything that isn't whole rupiah. */
export function wholeRupiah(typed: string): string | null {
  let text = typed.trim().replace(/^rp\.?\s*/i, '');
  const [, ahead, behind = '', thousand] = SHORT.exec(text) ?? [];
  if (ahead) text = (ahead + behind.padEnd(thousand ? 3 : 6, '0')).replace(/^0+/, '');
  const whole = /^\d{1,3}(?:([.,])\d{3})(?:\1\d{3})*$/.test(text) ? text.replace(/[.,]/g, '') : text;
  return /^[1-9]\d{0,11}$/.test(whole) ? whole : null;
}
/** People write 1.250.000 or 1,250,000, and a field goes on with the sign they began with. */
const signIn = (text: string): string => (text.includes('.') ? '.' : ',');
const grouped = (digits: string, sign: string): string => (/^[1-9]\d*$/.test(digits) ? digits.replace(/\B(?=(\d{3})+$)/g, sign) : digits);
/**
 * What a field shows after a key: "45000" stands as "45,000", so nobody misreads it by a zero. Only digits that were typed or taken out regroup what
 * stood there. Whoever types a sign of their own ("45000,50") keeps it as it is, because reading it as more digits would make a hundred times as much.
 *
 * `own`: the sign of the language that the screen speaks. In Indonesian "45,000" reads as forty-five, so there it stands as "45.000" whoever typed it.
 */
export function typedRupiah(next: string, was = '', own?: '.'): string {
  const sign = own ?? signIn(was);
  if (/^\d*$/.test(next)) return grouped(next, sign);
  let from = 0,
    to = 0;
  while (from < next.length && next[from] === was[from]) from++;
  while (to < next.length - from && to < was.length - from && next.at(-1 - to) === was.at(-1 - to)) to++;
  const digits = next.replaceAll(sign, ''),
    isGrouped = was !== '' && was === grouped(was.replaceAll(sign, ''), sign);
  if (isGrouped && /^\d*$/.test(digits) && /^\d*$/.test(next.slice(from, next.length - to))) return grouped(digits, sign);
  const whole = wholeRupiah(next);
  return whole ? grouped(whole, own ?? signIn(next)) : next;
}
