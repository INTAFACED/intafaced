import { parseUnboundedAmount, SCALE } from '@intafaced/money-math';

/** Exact numbers with 18 digits after the point, in the shared form of money. What the venue does with them is written here on purpose. */
export type D = bigint;
export const ONE: D = SCALE;

export function d(text: string | number): D {
  if (!/^-?\d+(?:\.\d+)?$/.test(String(text))) throw new Error(`"${text}" is not a plain number`);
  return parseUnboundedAmount(String(text));
}
/** As the venue writes numbers: whole ones end in ".0". */
export function text(value: D): string {
  const size = value < 0n ? -value : value;
  const part = (size % ONE).toString().padStart(18, '0').replace(/0+$/, '');
  return `${value < 0n ? '-' : ''}${size / ONE}.${part === '' ? '0' : part}`;
}
export const abs = (a: D): D => (a < 0n ? -a : a);
export const min = (a: D, b: D): D => (a < b ? a : b);
export const max = (a: D, b: D): D => (a > b ? a : b);
export const mul = (a: D, b: D): D => (a * b) / ONE;
export const div = (a: D, b: D): D => (a * ONE) / b;
export const sum = (all: readonly D[]): D => all.reduce((s, x) => s + x, 0n);
/** Cut to so many digits after the point: `up` away from zero. */
export function cut(value: D, digits: number, up = false): D {
  const step = 10n ** BigInt(18 - digits);
  const rest = value % step;
  if (rest === 0n) return value;
  return value - rest + (up ? (value < 0n ? -step : step) : 0n);
}
/** External: a price has at most five digits that count, and at most 6 minus the market's size digits after the point. Whole ones always fit. */
export function onStep(price: D, sizeDigits: number, up: boolean): D {
  const digits = (price / ONE).toString().replace(/^0$/, '').length;
  let places = Math.max(0, 6 - sizeDigits);
  if (digits > 0) places = Math.min(places, Math.max(0, 5 - digits));
  else {
    const zeros = /^0*/.exec((price % ONE).toString().padStart(18, '0'))?.[0].length ?? 0;
    places = Math.min(places, zeros + 5);
  }
  return cut(price, places, up);
}
export const fitsStep = (price: D, sizeDigits: number): boolean => price % ONE === 0n || onStep(price, sizeDigits, false) === price;
