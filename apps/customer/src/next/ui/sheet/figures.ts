/** Figures for the sheet. Exact ones come from `base/format.ts`; what is read off a line at another moment is rounded to whole dollars, so nobody takes it for a booked amount. */
import { abs, cmp, div, mul, round } from '../../base/dec.ts';
import { money } from '../../base/format.ts';
import type { Dec, Known } from '../../plug.ts';
export const held = <T>(k: Known<T> | undefined): T | null => (k && 'value' in k ? k.value : null);
const group = (s: string): string => s.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
/**
 * The decimals a number is written with, without its sign: -0.415 is "0.415" and 1e-7 is "0.0000001". Past the 18 that
 * `base/dec.ts` holds they are cut, not rounded, so that less than a half never becomes a half.
 */
export function fromNumber(n: number): Dec {
  const [mantissa = '0', exponent = '0'] = String(Math.abs(n)).split('e');
  const [w = '0', d = ''] = mantissa.split('.');
  const at = w.length + Number(exponent);
  const all = ('0'.repeat(Math.max(0, 1 - at)) + w + d).padEnd(at, '0');
  const point = Math.max(1, at);
  return `${all.slice(0, point)}.${all.slice(point, point + 18) || '0'}`;
}
/** `toFixed` on those decimals instead of the float behind them: a half goes up, as in `base/format.ts`. What is no number is never drawn as zero. */
function fixed(n: number, places: number, to = (a: Dec): Dec => a): string {
  if (!Number.isFinite(n)) return String(Math.abs(n));
  const [w = '0', d = ''] = round(to(fromNumber(n)), places, 'half-up').split('.');
  return w + (places ? `.${d.padEnd(places, '0')}` : '');
}
function apart(s: string): string {
  const [w = '0', d] = s.split('.');
  return group(w) + (d ? `.${d}` : '');
}
export const plain = (n: number, places: number): string => apart(fixed(n, places));
const isNil = (s: string): boolean => !/[1-9]/.test(s);
export function dollars(n: number | Dec | null, places = 2, plus = false): string {
  if (n === null) return 'Not known';
  if (typeof n === 'string') return money(n, { places, plus }).replace(/^(−|\+)?/, '$1$$');
  const s = plain(n, places);
  return `${isNil(s) ? '' : n < 0 ? '−' : plus ? '+' : ''}$${s}`;
}
/** What was made until now, in whole dollars from a hundred on. Below it the cents count, as in `rough`: −$2.56 is no −$3. */
export const gained = (n: number): string => dollars(n, Math.abs(n) >= 100 ? 0 : 2, true);
export function pct(n: number, places = 2, plus = true): string {
  const s = apart(fixed(n, places, (a) => mul(a, '100', 'half-up')));
  return `${isNil(s) ? '' : n < 0 ? '−' : plus ? '+' : ''}${s}%`;
}
export function brief(n: number): string {
  const a = Math.abs(n),
    [by, u] = a >= 1e12 ? [1e12, 'T'] : a >= 1e9 ? [1e9, 'B'] : a >= 1e6 ? [1e6, 'M'] : a >= 1e3 ? [1e3, 'K'] : [1, ''],
    places = a >= 100 * by || !u ? 0 : a >= 10 * by ? 1 : 2;
  return `$${fixed(a, places, (x) => div(x, String(by), 'floor'))}${u}`;
}
export const tone = (n: number | Dec | null): '' | 'up' | 'dn' =>
  typeof n === 'string'
    ? cmp(abs(n), '0.000000001') < 0
      ? ''
      : n.startsWith('-')
        ? 'dn'
        : 'up'
    : n === null || Math.abs(n) < 1e-9
      ? ''
      : n > 0
        ? 'up'
        : 'dn';
