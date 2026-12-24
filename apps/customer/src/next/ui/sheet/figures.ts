/** Figures for the sheet. Exact ones come from `base/format.ts`; what is read off a line at another moment is rounded to whole dollars, so nobody takes it for a booked amount. */
import type { Known } from '../../plug.ts';
export const held = <T>(k: Known<T> | undefined): T | null => (k && 'value' in k ? k.value : null);
const group = (s: string): string => s.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
export function plain(n: number, places: number): string {
  const [w = '0', d] = Math.abs(n).toFixed(places).split('.');
  return group(w) + (d ? `.${d}` : '');
}
const isNil = (s: string): boolean => !/[1-9]/.test(s);
export function dollars(n: number, places = 2, plus = false): string {
  const s = plain(n, places);
  return `${isNil(s) ? '' : n < 0 ? '−' : plus ? '+' : ''}$${s}`;
}
export function pct(n: number, places = 2, plus = true): string {
  const s = plain(n * 100, places);
  return `${isNil(s) ? '' : n < 0 ? '−' : plus ? '+' : ''}${s}%`;
}
export function brief(n: number): string {
  const a = Math.abs(n),
    [v, u] = a >= 1e12 ? [a / 1e12, 'T'] : a >= 1e9 ? [a / 1e9, 'B'] : a >= 1e6 ? [a / 1e6, 'M'] : a >= 1e3 ? [a / 1e3, 'K'] : [a, ''];
  return `$${v >= 100 || !u ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2)}${u}`;
}
/** As many places as a price of this height needs. */
export const placesOf = (p: number): number =>
  p >= 10_000 ? 0 : p >= 1000 ? 1 : p >= 100 ? 2 : p >= 10 ? 3 : p >= 1 ? 4 : p >= 0.1 ? 5 : p >= 0.01 ? 6 : 7;
export const tone = (n: number | null): '' | 'up' | 'dn' => (n === null || Math.abs(n) < 1e-9 ? '' : n > 0 ? 'up' : 'dn');
