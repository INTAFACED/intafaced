import { SCALE, add, compare, div, formatAmount, mul, parseAmount, sub } from '@intafaced/money-math';
import type { Decimal } from './types';

export type Scaled = bigint;
export const ZERO: Scaled = 0n;

export function dec(value: Decimal | null | undefined): Scaled | null {
  if (value === null || value === undefined) return null;
  try {
    return parseAmount(value);
  } catch {
    return null;
  }
}

export function str(value: Scaled): Decimal {
  return formatAmount(value);
}

export function decOrNull(value: Scaled | null): Decimal | null {
  return value === null ? null : formatAmount(value);
}

export function isPositive(value: Decimal | null | undefined): boolean {
  const parsed = dec(value);
  return parsed !== null && parsed > 0n;
}

export function times(a: Scaled, b: Scaled): Scaled {
  return mul(a, b, 'half-up');
}

export function ratio(a: Scaled, b: Scaled): Scaled | null {
  if (b === 0n) return null;
  return div(a, b, 'half-up');
}

export { SCALE, add, sub, compare };

export function fractionDigits(value: Decimal | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  if (dec(value) === null) return null;
  const [, fraction = ''] = value.trim().replace(/^-/, '').split('.');
  return fraction.replace(/0+$/, '').length;
}

export function roundScaled(value: Scaled, places: number, mode: 'half-up' | 'down' = 'half-up'): Scaled {
  const p = Math.max(0, Math.min(18, places));
  const unit = 10n ** BigInt(18 - p);
  const negative = value < 0n;
  const abs = negative ? -value : value;
  let units = abs / unit;
  if (mode === 'half-up' && (abs % unit) * 2n >= unit) units += 1n;
  const rounded = units * unit;
  return negative ? -rounded : rounded;
}

export function toFixedString(value: Scaled, places: number): string {
  const p = Math.max(0, Math.min(18, places));
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const unit = 10n ** BigInt(18 - p);
  const units = abs / unit;
  const whole = units / 10n ** BigInt(p);
  const fraction = (units % 10n ** BigInt(p)).toString().padStart(p, '0');
  return `${negative && units !== 0n ? '-' : ''}${whole}${p > 0 ? `.${fraction}` : ''}`;
}

export function maxOf(values: readonly Scaled[]): Scaled | null {
  let best: Scaled | null = null;
  for (const v of values) if (best === null || v > best) best = v;
  return best;
}
export function minOf(values: readonly Scaled[]): Scaled | null {
  let best: Scaled | null = null;
  for (const v of values) if (best === null || v < best) best = v;
  return best;
}
export function sumOf(values: readonly Scaled[]): Scaled {
  let total = 0n;
  for (const v of values) total += v;
  return total;
}

export function compareDecimal(a: Decimal | null | undefined, b: Decimal | null | undefined): -1 | 0 | 1 | null {
  const x = dec(a);
  const y = dec(b);
  if (x === null || y === null) return null;
  return compare(x, y);
}

export function signOf(value: Decimal | null | undefined): 1 | -1 | 0 | null {
  const parsed = dec(value);
  if (parsed === null) return null;
  return parsed > 0n ? 1 : parsed < 0n ? -1 : 0;
}
