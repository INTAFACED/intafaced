/**
 * Pure BigInt exact-decimal scaling helpers for compact wire payloads (`facts.dayLines`, `facts.marketDays`).
 * Never uses floating point for prices or volumes; preserves every decimal digit up to `MAX_COMPACT_SCALE` (18).
 */
export const MAX_COMPACT_SCALE = 18;

const SIGNED_INT = /^-?\d+$/;
const SIGNED_DECIMAL = /^-?\d+(?:\.\d+)?$/;

function trimmedFractionLength(text: string): number | null {
  if (!SIGNED_DECIMAL.test(text)) return null;
  const dot = text.indexOf('.');
  if (dot < 0) return 0;
  let end = text.length;
  while (end > dot + 1 && text.charCodeAt(end - 1) === 48) end -= 1;
  return end - dot - 1;
}

/**
 * Smallest scale (0..MAX_COMPACT_SCALE) that represents every non-null decimal string in `values` as an exact integer.
 * Returns `null` if any value is malformed or requires more than `MAX_COMPACT_SCALE` fractional digits.
 */
export function decimalScaleOf(values: Iterable<string | null | undefined>): number | null {
  let scale = 0;
  for (const value of values) {
    if (value === null || value === undefined) continue;
    const digits = trimmedFractionLength(value);
    if (digits === null || digits > MAX_COMPACT_SCALE) return null;
    if (digits > scale) scale = digits;
  }
  return scale;
}

/** Parses an optionally signed decimal string into an exact BigInt integer at `10^scale`. Returns `null` on precision loss or bad format. */
export function parseScaledDecimal(text: string, scale: number): bigint | null {
  if (!Number.isInteger(scale) || scale < 0 || scale > MAX_COMPACT_SCALE) return null;
  if (!SIGNED_DECIMAL.test(text)) return null;
  const negative = text.charCodeAt(0) === 45;
  const start = negative ? 1 : 0;
  const dot = text.indexOf('.', start);
  const whole = dot < 0 ? text.slice(start) : text.slice(start, dot);
  let frac = '';
  if (dot >= 0) {
    let end = text.length;
    while (end > dot + 1 && text.charCodeAt(end - 1) === 48) end -= 1;
    frac = text.slice(dot + 1, end);
  }
  if (frac.length > scale) return null;
  const value = BigInt(whole + frac) * 10n ** BigInt(scale - frac.length);
  return negative && value !== 0n ? -value : value;
}

/** Formats an exact BigInt scaled by `10^scale` into a canonical decimal string with no trailing fractional zeros. */
export function formatScaledDecimal(value: bigint, scale: number): string {
  if (value === 0n) return '0';
  const sign = value < 0n ? '-' : '';
  const digits = (value < 0n ? -value : value).toString();
  if (scale === 0) return sign + digits;
  if (digits.length <= scale) {
    const padded = '0'.repeat(scale - digits.length) + digits;
    let end = padded.length;
    while (end > 0 && padded.charCodeAt(end - 1) === 48) end -= 1;
    return `${sign}0.${padded.slice(0, end)}`;
  }
  const point = digits.length - scale;
  let end = digits.length;
  while (end > point && digits.charCodeAt(end - 1) === 48) end -= 1;
  const whole = sign + digits.slice(0, point);
  return end === point ? whole : `${whole}.${digits.slice(point, end)}`;
}

/** Parses an exact signed base-10 integer string into a BigInt. */
export function parseSignedInt(text: string): bigint | null {
  return SIGNED_INT.test(text) ? BigInt(text) : null;
}
