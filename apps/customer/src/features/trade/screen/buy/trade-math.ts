import { SCALE, dec, fractionDigits, str, type Scaled } from '../../../../data/decimal';

export { dec, str, fractionDigits };
export type { Scaled };

export function mulDown(a: Scaled, b: Scaled): Scaled {
  return (a * b) / SCALE;
}

export function mulUp(a: Scaled, b: Scaled): Scaled {
  const product = a * b;
  return product / SCALE + (product % SCALE === 0n ? 0n : 1n);
}

export function divDown(a: Scaled, b: Scaled): Scaled | null {
  return b > 0n ? (a * SCALE) / b : null;
}

export function floorToStep(value: Scaled, step: Scaled): Scaled {
  return step > 0n && value > 0n ? (value / step) * step : 0n;
}

export function isMultipleOf(value: Scaled, step: Scaled): boolean {
  return step > 0n && value % step === 0n;
}

export function bpsRatio(bps: number): Scaled {
  return (BigInt(bps) * SCALE) / 10_000n;
}

export function toPlaces(value: Scaled, places: number): string {
  const p = Math.max(0, Math.min(18, places));
  const unit = 10n ** BigInt(18 - p);
  return str((value / unit) * unit);
}

export function ceilToStep(value: Scaled, step: Scaled): Scaled {
  if (step <= 0n || value <= 0n) return 0n;
  return value % step === 0n ? value : (value / step + 1n) * step;
}

export function divUp(a: Scaled, b: Scaled): Scaled | null {
  if (b <= 0n) return null;
  const product = a * SCALE;
  return product / b + (product % b === 0n ? 0n : 1n);
}

export function ceilPlaces(value: Scaled, places: number): Scaled {
  const p = Math.max(0, Math.min(18, places));
  return ceilToStep(value, 10n ** BigInt(18 - p));
}
