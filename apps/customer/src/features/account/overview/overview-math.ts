import { parseAmount } from '../../../shared/money';

export function shareOf(part: string, whole: string): string | null {
  const p = parseAmount(part);
  const w = parseAmount(whole);
  if (w <= 0n || p < 0n) return null;
  const hundredths = (p * 20_000n + w) / (2n * w);
  const whole_ = hundredths / 100n;
  const fraction = (hundredths % 100n).toString().padStart(2, '0');
  return `${whole_}.${fraction}`;
}

export function ringDegrees(share: string | null): string | null {
  if (share === null) return null;
  const [whole = '0', fraction = '00'] = share.split('.');
  const hundredths = BigInt(whole) * 100n + BigInt(fraction);
  const capped = hundredths > 10_000n ? 10_000n : hundredths;
  return ((capped * 360n + 5_000n) / 10_000n).toString();
}
