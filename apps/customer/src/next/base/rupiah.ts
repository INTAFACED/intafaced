import type { Dec } from '../plug.ts';
import { noLess } from './cents.ts';
import { div } from './dec.ts';
import { money } from './format.ts';

/** "Rp 45,000". Whole rupiah: nobody prices in hundredths of one. */
export const rupiah = (whole: string): string => 'Rp ' + money(whole, { places: 0 });
/** What so many rupiah cost in dollars, rounded up to the next cent. The service works out the same and refuses any other. */
export const inDollars = (whole: string, perDollar: string): Dec => noLess(div(whole, perDollar, 'ceil'));
/** "45000", "45.000" and "45,000", as people in Indonesia and elsewhere write it. Null: anything that isn't whole rupiah. */
export function wholeRupiah(typed: string): string | null {
  const text = typed.trim().replace(/^rp\.?\s*/i, '');
  const whole = /^\d{1,3}(?:([.,])\d{3})(?:\1\d{3})*$/.test(text) ? text.replace(/[.,]/g, '') : text;
  return /^[1-9]\d{0,11}$/.test(whole) ? whole : null;
}
const grouped = (digits: string): string => (/^[1-9]\d*$/.test(digits) ? digits.replace(/\B(?=(\d{3})+$)/g, ',') : digits);
/**
 * What a field shows after a key: "45000" stands as "45,000", so nobody misreads it by a zero. Only digits that were typed or taken out regroup what
 * stood there. Whoever types a sign of their own ("45000,50") keeps it as it is, because reading it as more digits would make a hundred times as much.
 */
export function typedRupiah(next: string, was = ''): string {
  if (/^\d*$/.test(next)) return grouped(next);
  let from = 0,
    to = 0;
  while (from < next.length && next[from] === was[from]) from++;
  while (to < next.length - from && to < was.length - from && next.at(-1 - to) === was.at(-1 - to)) to++;
  const digits = next.replaceAll(',', '');
  if (was !== '' && was === grouped(was.replaceAll(',', '')) && /^\d*$/.test(digits) && /^\d*$/.test(next.slice(from, next.length - to)))
    return grouped(digits);
  const whole = wholeRupiah(next);
  return whole ? grouped(whole) : next;
}
