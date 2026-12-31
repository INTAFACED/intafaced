/** How a number looks. Exact text in, text for a person out. Every sign is a real minus, and every digit has one width. */
import type { Dec, Known, Time } from '../plug.ts';
import { div, inUnits, mul, places } from './dec.ts';

export const UNKNOWN = 'Unknown';
const MINUS = '−';

/**
 * Exactly `count` decimals, thousands apart: "45,312.00". The sign is that of what is shown, so that "-0.001" never reads "−0.00". An open desk writes
 * hundreds of these a second, so the amount is read and rounded once.
 */
function signed(a: Dec, count: number, plus: boolean): string {
  const units = inUnits(a, count, 'half-up'),
    all = (units < 0n ? -units : units).toString().padStart(count + 1, '0'),
    whole = all.length - count;
  let out = units < 0n ? MINUS : units > 0n && plus ? '+' : '';
  for (let i = 0; i < whole; i++) out += (i > 0 && (whole - i) % 3 === 0 ? ',' : '') + all[i]!;
  return count ? `${out}.${all.slice(whole)}` : out;
}

/** A price by its step: `price('45312', market.priceStep('45312'))` is "45,312". */
export const price = (a: Dec, step: Dec): string => signed(a, places(step), false);
/** A size by the market's size step: "0.25000". */
export const size = (a: Dec, step: Dec): string => signed(a, places(step), false);
/** An amount of money: "1,204.50". With `plus`, a gain says "+". */
export const money = (a: Dec, how: { plus?: boolean; places?: number } = {}): string => signed(a, how.places ?? 2, how.plus ?? false);
/** An amount somebody named, every digit of it and none that they didn't say: "$10,000", "$10,000.50". */
export const asNamed = (a: Dec): string => {
  const digits = places(a);
  return `$${money(a, { places: digits && Math.max(2, digits) })}`;
};
const UNITS = [
  ['1', ''],
  ['1000', 'K'],
  ['1000000', 'M'],
  ['1000000000', 'B'],
  ['1000000000000', 'T'],
] as const;
/** For a list or an axis, three figures: "2.71B", "548M", "12.4K", "840". */
export function short(a: Dec): string {
  for (const [unit, name] of UNITS) {
    const v = div(a, unit, 'half-up'),
      // Below 10 with two decimals, below 100 with one, below 1,000 with none: each of them is less than a thousand of the smallest step that is shown.
      fits = (count: number): boolean => {
        const units = inUnits(v, count, 'half-up');
        return -1000n < units && units < 1000n;
      };
    if (!fits(0)) continue;
    const count = fits(2) ? 2 : fits(1) ? 1 : 0;
    return signed(v, name ? count : Math.min(2, count * 2), false) + name;
  }
  return `${signed(div(a, '1000000000000', 'half-up'), 0, false)}T`;
}
/** A share as a percentage: "0.0170" is "+1.70%". */
export const percent = (a: Dec, how: { plus?: boolean; places?: number } = {}): string =>
  `${signed(mul(a, '100', 'half-up'), how.places ?? 2, how.plus ?? true)}%`;

/** How long ago, in the largest whole unit: "4 s", "12 min", "3 h", "2 d". */
export function age(at: Time, now: Time): string {
  const s = Math.max(0, Math.floor((now - at) / 1000));
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  if (s < 172800) return `${Math.floor(s / 3600)} h`;
  return `${Math.floor(s / 86400)} d`;
}
/** Time left: "04:12" or "1:04:12". */
export function countdown(to: Time, now: Time): string {
  const s = Math.max(0, Math.ceil((to - now) / 1000));
  const two = (n: number) => String(n).padStart(2, '0');
  const h = Math.floor(s / 3600);
  return `${h ? `${h}:` : ''}${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
}
/** The time of day where the person is: "14:05:09". */
export const clock = (at: Time): string => {
  const d = new Date(at),
    two = (n: number): string => (n < 10 ? `0${n}` : String(n));
  return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
};

/** A known or old value drawn by `draw`; "…" while it loads; "Unknown" when it is not known. An old one needs its age beside it. */
export function show<T>(known: Known<T>, draw: (value: T) => string | null): string {
  if (known.is === 'loading') return '…';
  if (known.is === 'unknown') return UNKNOWN;
  return draw(known.value) ?? UNKNOWN;
}
