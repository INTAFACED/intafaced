/**
 * Money arithmetic and display for the templates. Amounts stay decimal strings; sums are scaled bigint. No
 * parseFloat, Number() or toFixed() on an amount. Display goes through `packages/i18n`, in the display language.
 */
import { displayLocale, formatMoneyToParts, joinParts } from '@intafaced/i18n';
import { decimalsOf, fromScaled, toScaled } from '../../components/amount-input-logic.js';
import type { DecimalString, Money } from './types.js';

const DECIMAL = /^-?\d+(\.\d+)?$/;

/** True for a canonical decimal string ("12", "-0.50"). */
export function isDecimal(value: unknown): value is DecimalString {
  return typeof value === 'string' && DECIMAL.test(value);
}

function assertDecimal(value: unknown): asserts value is DecimalString {
  if (!isDecimal(value)) throw new TypeError(`Not a decimal string: ${String(value)}`);
}

/** Sum of decimal strings, exact, at the largest scale among them. */
export function sumDecimals(values: readonly DecimalString[]): DecimalString {
  values.forEach(assertDecimal);
  const scale = Math.max(0, ...values.map(decimalsOf));
  return fromScaled(
    values.reduce((acc, v) => acc + toScaled(v, scale), 0n),
    scale,
  );
}

/** a - b, exact. */
export function subtractDecimals(a: DecimalString, b: DecimalString): DecimalString {
  assertDecimal(a);
  assertDecimal(b);
  const scale = Math.max(decimalsOf(a), decimalsOf(b));
  return fromScaled(toScaled(a, scale) - toScaled(b, scale), scale);
}

function compare(a: DecimalString, b: DecimalString): number {
  const scale = Math.max(decimalsOf(a), decimalsOf(b));
  const d = toScaled(a, scale) - toScaled(b, scale);
  return d === 0n ? 0 : d > 0n ? 1 : -1;
}

export interface Part {
  label: string;
  value: DecimalString;
}

export type Reconciled =
  { ok: true; parts: readonly Part[] } | { ok: false; reason: 'parts-exceed-total' | 'negative-part' | 'mixed-assets' };

/**
 * A chart's parts must add up to the total it shows. Parts short of the total gain an "other"
 * part for the difference; parts over the total, or a negative part, can't be drawn honestly and are refused.
 */
export function reconcileParts(total: DecimalString, parts: readonly Part[], otherLabel = 'Other'): Reconciled {
  assertDecimal(total);
  if (parts.some((p) => compare(p.value, '0') < 0)) return { ok: false, reason: 'negative-part' };
  const sum = sumDecimals(parts.map((p) => p.value));
  const c = compare(sum, total);
  if (c > 0) return { ok: false, reason: 'parts-exceed-total' };
  if (c === 0) return { ok: true, parts };
  return { ok: true, parts: [...parts, { label: otherLabel, value: subtractDecimals(total, sum) }] };
}

/** Sum of Money in one asset; refuses to add different assets. */
export function sumMoney(items: readonly Money[]): Money | null {
  if (items.length === 0) return null;
  const asset = items[0]!.asset;
  if (items.some((m) => m.asset !== asset)) return null;
  return { value: sumDecimals(items.map((m) => m.value)), asset, test: items.some((m) => m.test) };
}

/** Typographic minus (U+2212), the one the app writes for every negative figure. */
const MINUS = '\u2212';

/**
 * A money figure in the display language, through `packages/i18n`: "1234.5" GBP is "£1,234.5" in English and
 * "1.234,5 £" in German; "0.25" BTC is "0.25 BTC". The decimals are shown exactly as given (the API sets precision).
 * A minus is the typographic one ("−£50.00"); `signed` puts a plus on a positive figure.
 */
export function formatMoney(money: Money, opts: { signed?: boolean } = {}): string {
  assertDecimal(money.value);
  const digits = decimalsOf(money.value);
  const parts = formatMoneyToParts(money.value, money.asset, displayLocale(), {
    minFractionDigits: digits,
    maxFractionDigits: digits,
    signDisplay: opts.signed ? 'exceptZero' : 'auto',
  });
  return joinParts(parts.map((part) => (part.type === 'minusSign' && part.value === '-' ? { ...part, value: MINUS } : part)));
}
