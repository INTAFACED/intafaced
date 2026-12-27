/** Exact amounts: text outside, whole numbers of 10^-18 inside, never a float. */
import { formatAmount, parseAmount } from '@intafaced/money-math';

export const D = { of: (text) => parseAmount(String(text)), say: formatAmount };
export const commas = (t) => t.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
export const many = (t) => {
  const [w, r] = String(t).split('.');
  return commas(w) + (r ? `.${r}` : '');
};
const big = (v) => (typeof v === 'bigint' ? v : D.of(v));
/** Whole cents, cut like every dollar in the files (`toCents` in src/domain/tables.ts), so that one amount is the same wherever it stands. */
export function cash(v, places = 2, sign = '') {
  const x = big(v),
    unit = 10n ** BigInt(18 - places),
    r = (x < 0n ? -x : x) / unit,
    whole = r / 10n ** BigInt(places),
    rest = places ? `.${String(r % 10n ** BigInt(places)).padStart(places, '0')}` : '';
  return `${r === 0n ? '' : x < 0n ? '−' : sign}$${commas(String(whole))}${rest}`;
}
/** An amount as the page shows it: dollars, its first two decimals, and every further one, which stand beside them and are not rounded into them. */
export function parts(v) {
  const x = big(v),
    [w, t = ''] = D.say(x < 0n ? -x : x).split('.'),
    tail = t + '0'.repeat(Math.max(0, 2 - t.length));
  return { minus: x < 0n ? '−' : '', dollars: commas(w), cents: tail.slice(0, 2), rest: tail.slice(2) };
}
