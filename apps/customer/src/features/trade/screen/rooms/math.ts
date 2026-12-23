import { dec, str, sub, type Scaled } from '../../../../data/decimal';

export type Decimal = string;

export function positive(value: string | null | undefined): Scaled | null {
  const parsed = dec(value?.trim() ? value.trim() : null);
  return parsed !== null && parsed > 0n ? parsed : null;
}

export function onStep(value: Decimal, step: Decimal): boolean {
  const v = dec(value);
  const s = positive(step);
  return v !== null && s !== null && v % s === 0n;
}

export function minus(a: Decimal | null, b: Decimal | null): Decimal | null {
  const x = dec(a);
  const y = dec(b);
  return x === null || y === null ? null : str(sub(x, y));
}

export function compareDecimals(a: Decimal | null, b: Decimal | null): -1 | 0 | 1 | null {
  const x = dec(a);
  const y = dec(b);
  if (x === null || y === null) return null;
  return x < y ? -1 : x > y ? 1 : 0;
}
