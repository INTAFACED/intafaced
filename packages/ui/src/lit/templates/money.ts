import { displayLocale, formatMoneyToParts, joinParts } from '@intafaced/i18n';
import { decimalsOf, fromScaled, toScaled } from '../../components/amount-input-logic.js';
import type { DecimalString, Money } from './types.js';

const DECIMAL = /^-?\d+(\.\d+)?$/;

export function isDecimal(value: unknown): value is DecimalString {
  return typeof value === 'string' && DECIMAL.test(value);
}

function assertDecimal(value: unknown): asserts value is DecimalString {
  if (!isDecimal(value)) throw new TypeError(`Not a decimal string: ${String(value)}`);
}

export function sumDecimals(values: readonly DecimalString[]): DecimalString {
  values.forEach(assertDecimal);
  const scale = Math.max(0, ...values.map(decimalsOf));
  return fromScaled(
    values.reduce((acc, v) => acc + toScaled(v, scale), 0n),
    scale,
  );
}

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

export function reconcileParts(total: DecimalString, parts: readonly Part[], otherLabel = 'Other'): Reconciled {
  assertDecimal(total);
  if (parts.some((p) => compare(p.value, '0') < 0)) return { ok: false, reason: 'negative-part' };
  const sum = sumDecimals(parts.map((p) => p.value));
  const c = compare(sum, total);
  if (c > 0) return { ok: false, reason: 'parts-exceed-total' };
  if (c === 0) return { ok: true, parts };
  return { ok: true, parts: [...parts, { label: otherLabel, value: subtractDecimals(total, sum) }] };
}

export function sumMoney(items: readonly Money[]): Money | null {
  if (items.length === 0) return null;
  const asset = items[0]!.asset;
  if (items.some((m) => m.asset !== asset)) return null;
  return { value: sumDecimals(items.map((m) => m.value)), asset, test: items.some((m) => m.test) };
}

const MINUS = '\u2212';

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
