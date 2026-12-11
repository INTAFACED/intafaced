import { parseAmount } from '../../../shared/money';

/**
 * The share one part of the trading account is of its value, as a percentage with two places ("62.50"), worked in scaled
 * bigint from the venue's own decimal strings (AGENTS.md floor 2: never a `number`). Null when the share has no meaning:
 * a value of zero or below, or a part below zero. Rounded half up at the second place.
 */
export function shareOf(part: string, whole: string): string | null {
  const p = parseAmount(part);
  const w = parseAmount(whole);
  if (w <= 0n || p < 0n) return null;
  // Hundredths of a percent, plus half a step for rounding.
  const hundredths = (p * 20_000n + w) / (2n * w);
  const whole_ = hundredths / 100n;
  const fraction = (hundredths % 100n).toString().padStart(2, '0');
  return `${whole_}.${fraction}`;
}

/** The share as a whole number of degrees round a ring (0 to 360), for the chart's arc; null with no share. */
export function ringDegrees(share: string | null): string | null {
  if (share === null) return null;
  const [whole = '0', fraction = '00'] = share.split('.');
  const hundredths = BigInt(whole) * 100n + BigInt(fraction);
  const capped = hundredths > 10_000n ? 10_000n : hundredths;
  // 360 degrees per 10,000 hundredths, rounded half up.
  return ((capped * 360n + 5_000n) / 10_000n).toString();
}
