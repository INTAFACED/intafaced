import { SCALE, dec, ratio, str, sub, times, type Scaled } from '../../../../data/decimal';

export type Decimal = string;

export function positive(value: string | null | undefined): Scaled | null {
  const parsed = dec(value?.trim() ? value.trim() : null);
  return parsed !== null && parsed > 0n ? parsed : null;
}

export function notional(price: Decimal | null, amount: Decimal | null): Decimal | null {
  const p = dec(price);
  const a = dec(amount);
  return p === null || a === null ? null : str(times(p, a));
}

export function floorToStep(value: Decimal, step: Decimal): Decimal | null {
  const v = positive(value);
  const s = positive(step);
  if (v === null || s === null) return null;
  return str((v / s) * s);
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

export function percentOf(part: Decimal | null, whole: Decimal | null, places = 2): Decimal | null {
  const p = dec(part);
  const w = dec(whole);
  if (p === null || w === null) return null;
  const r = ratio(p, w);
  if (r === null) return null;
  const hundred = dec('100')!;
  const pct = times(r, hundred);
  const factor = SCALE / 10n ** BigInt(places);
  const rounded = ((pct + factor / 2n) / factor) * factor;
  return str(rounded);
}

export function splitEqual(total: Decimal, count: number, lot: Decimal): Decimal[] | null {
  const t = positive(total);
  const l = positive(lot);
  if (t === null || l === null || !Number.isInteger(count) || count < 1) return null;
  const each = (t / BigInt(count) / l) * l;
  if (each <= 0n) return null;
  const parts = Array.from({ length: count }, () => each);
  parts[count - 1] = t - each * BigInt(count - 1);
  return parts.map(str);
}

export function splitWeighted(total: Decimal, weights: readonly number[], lot: Decimal): Decimal[] | null {
  const t = positive(total);
  const l = positive(lot);
  if (t === null || l === null || weights.length < 1 || weights.some((w) => !Number.isInteger(w) || w < 1)) return null;
  const sum = weights.reduce((a, b) => a + b, 0);
  const parts = weights.map((w) => ((t * BigInt(w)) / BigInt(sum) / l) * l);
  if (parts.some((p) => p <= 0n)) return null;
  const used = parts.slice(0, -1).reduce((a, b) => a + b, 0n);
  parts[parts.length - 1] = t - used;
  return parts.map(str);
}

export function priceLadder(start: Decimal, end: Decimal, count: number, tick: Decimal): Decimal[] | null {
  const a = positive(start);
  const b = positive(end);
  const t = positive(tick);
  if (a === null || b === null || t === null || !Number.isInteger(count) || count < 2) return null;
  const n = BigInt(count - 1);
  const prices: Decimal[] = [];
  for (let i = 0n; i <= n; i += 1n) {
    const raw = a + ((b - a) * i) / n;
    prices.push(str(((raw + t / 2n) / t) * t));
  }
  return prices;
}
