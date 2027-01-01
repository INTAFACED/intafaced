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
