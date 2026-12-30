/**
 * Exact amounts as text. The arithmetic is INTAFACED's own money code (`packages/ledger-client/src/money.ts`, which
 * `money-math` exports): whole numbers of 10^-18, never a float. Here each function takes and gives text.
 */
import type { Dec } from '../plug.ts';

const DECIMALS = 18;
const SCALE = 10n ** BigInt(DECIMALS);
const FORM = /^(-)?(\d+)(?:\.(\d+))?$/;

/** `floor` goes down, `ceil` goes up, `half-up` to the nearest. */
export type Rounding = 'floor' | 'ceil' | 'half-up';

function parse(input: Dec): bigint {
  const m = typeof input === 'string' ? FORM.exec(input.trim()) : null;
  if (!m) throw new Error(`Not an exact amount: ${JSON.stringify(input)}`);
  const frac = m[3] ?? '';
  if (frac.length > DECIMALS) throw new Error(`"${input}" has more than ${DECIMALS} decimals`);
  const value = BigInt(m[2] ?? '0') * SCALE + BigInt(frac.padEnd(DECIMALS, '0'));
  return m[1] ? -value : value;
}

function text(value: bigint): Dec {
  const abs = value < 0n ? -value : value;
  const frac = (abs % SCALE).toString().padStart(DECIMALS, '0').replace(/0+$/, '');
  return `${value < 0n ? '-' : ''}${abs / SCALE}${frac && `.${frac}`}`;
}

/** For summing many amounts before formatting the result. Each atom is 10^-18 of the same unit. */
export { parse as toAtoms, text as fromAtoms };

function divide(numerator: bigint, denominator: bigint, rounding: Rounding): bigint {
  if (denominator === 0n) throw new Error('Division by zero');
  const negative = numerator < 0n !== denominator < 0n;
  const n = numerator < 0n ? -numerator : numerator;
  const d = denominator < 0n ? -denominator : denominator;
  let q = n / d;
  const r = n % d;
  if (r !== 0n) {
    if (rounding === 'ceil' && !negative) q += 1n;
    if (rounding === 'floor' && negative) q += 1n;
    if (rounding === 'half-up' && r * 2n >= d) q += 1n;
  }
  return negative ? -q : q;
}

/** True for text the rest of this file can read: use it on what a person types. */
export const isDec = (input: string): boolean => FORM.test(input.trim()) && (input.trim().split('.')[1]?.length ?? 0) <= DECIMALS;
/** The same amount in its shortest form: "1.500" becomes "1.5". */
export const plain = (a: Dec): Dec => text(parse(a));
export const add = (...all: readonly Dec[]): Dec => text(all.reduce((sum, a) => sum + parse(a), 0n));
export const sub = (a: Dec, b: Dec): Dec => text(parse(a) - parse(b));
export const mul = (a: Dec, b: Dec, rounding: Rounding): Dec => text(divide(parse(a) * parse(b), SCALE, rounding));
export const div = (a: Dec, b: Dec, rounding: Rounding): Dec => text(divide(parse(a) * SCALE, parse(b), rounding));
export const neg = (a: Dec): Dec => text(-parse(a));
export const abs = (a: Dec): Dec => (parse(a) < 0n ? neg(a) : plain(a));
export const cmp = (a: Dec, b: Dec): -1 | 0 | 1 => {
  const [x, y] = [parse(a), parse(b)];
  return x < y ? -1 : x > y ? 1 : 0;
};
export const min = (a: Dec, b: Dec): Dec => (cmp(a, b) <= 0 ? a : b);
export const max = (a: Dec, b: Dec): Dec => (cmp(a, b) >= 0 ? a : b);
export const sign = (a: Dec): -1 | 0 | 1 => cmp(a, '0');
export const isZero = (a: Dec): boolean => sign(a) === 0;
/** The middle one, and halfway between the two in the middle of an even number of them. Null for none. */
export function median(all: readonly Dec[]): Dec | null {
  const s = [...all].sort(cmp),
    low = s[(s.length - 1) >> 1],
    high = s[s.length >> 1];
  return low === undefined || high === undefined ? null : low === high ? high : mul(add(low, high), '0.5', 'half-up');
}

/** Whole shares which add up to the requested units. Keep the exact remainders, even when two weights differ by a single last digit. */
export function apportion(parts: readonly Dec[], units: 100 | 1000): bigint[] | null {
  const weights = parts.map(parse),
    whole = weights.reduce((sum, w) => sum + w, 0n);
  if (weights.some((w) => w < 0n)) return null;
  if (whole === 0n) return weights;
  const scaled = weights.map((w) => w * BigInt(units)),
    out = scaled.map((n) => n / whole),
    rank = scaled.map((n, i) => ({ i, left: n % whole })).sort((a, b) => (a.left > b.left ? -1 : a.left < b.left ? 1 : 0));
  let remaining = BigInt(units) - out.reduce((a, b) => a + b, 0n);
  for (const { i } of rank) {
    if (remaining === 0n) break;
    out[i]! += 1n;
    remaining--;
  }
  return out;
}

/** To a multiple of `step`: a size to its size step, a price to its price step. */
export const toStep = (a: Dec, step: Dec, rounding: Rounding): Dec => {
  const s = parse(step);
  return text(divide(parse(a), s, rounding) * s);
};
/** What one unit of the last of so many decimals is in the whole numbers above. */
const UNITS = Array.from({ length: DECIMALS + 1 }, (_, places) => 10n ** BigInt(DECIMALS - places));
const unitOf = (places: number): bigint => UNITS[places] ?? 10n ** BigInt(DECIMALS - places);
/** To a number of decimals, 0 to 18. */
export const round = (a: Dec, places: number, rounding: Rounding): Dec => {
  const unit = unitOf(places);
  return text(divide(parse(a), unit, rounding) * unit);
};
/** The same, as a count of the smallest step that is shown: "1.005" to 2 decimals is 101. For writing an amount without reading it again and again. */
export const inUnits = (a: Dec, places: number, rounding: Rounding): bigint => divide(parse(a), unitOf(places), rounding);
const stepPlaces = new Map<Dec, number>();
/** The number of decimals in a step: "0.01" has 2, "10" has 0. */
export function places(step: Dec): number {
  let count = stepPlaces.get(step);
  if (count === undefined) {
    count = plain(step).split('.')[1]?.length ?? 0;
    if (stepPlaces.size > 200) stepPlaces.clear();
    stepPlaces.set(step, count);
  }
  return count;
}

/** From a float that is only for drawing, such as a height in the chart, to an exact price on its step. */
export const fromPixel = (value: number, step: Dec): Dec => toStep(value.toFixed(Math.min(DECIMALS, places(step) + 2)), step, 'half-up');
/** For drawing only: a height, a width, a bar. Never for money. */
export const toPixel = (a: Dec): number => Number(a);
