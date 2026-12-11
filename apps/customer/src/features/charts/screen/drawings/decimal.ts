import { dec, fractionDigits, roundScaled, times, ratio, add, sub, toFixedString, type Scaled } from '../../../../data/decimal';

export type Decimal = string;
export { dec, add, sub, times, ratio, type Scaled };

function tickPlaces(tick: Decimal): number | null {
  const scaled = dec(tick);
  if (scaled === null || scaled <= 0n) return null;
  return fractionDigits(tick);
}

export function roundToTick(value: Decimal | Scaled, tick: Decimal): Decimal | null {
  const v = typeof value === 'bigint' ? value : dec(value);
  const t = dec(tick);
  const places = tickPlaces(tick);
  if (v === null || t === null || t <= 0n || places === null) return null;
  const negative = v < 0n;
  const a = negative ? -v : v;
  let steps = a / t;
  if ((a % t) * 2n >= t) steps += 1n;
  const snapped = steps * t;
  return toFixedString(negative ? -snapped : snapped, places);
}

export function priceFromNumber(price: number, tick: Decimal): Decimal | null {
  if (!Number.isFinite(price)) return null;
  return roundToTick(price.toFixed(18), tick);
}

export function diffAtTick(a: Decimal, b: Decimal, tick: Decimal): Decimal | null {
  const x = dec(a);
  const y = dec(b);
  if (x === null || y === null) return null;
  return roundToTick(sub(y, x), tick);
}

export function percentChange(a: Decimal, b: Decimal): Decimal | null {
  const x = dec(a);
  const y = dec(b);
  if (x === null || y === null || x === 0n) return null;
  const change = ratio(sub(y, x), x);
  if (change === null) return null;
  return toFixedString(roundScaled(times(change, 100n * 10n ** 18n), 2), 2);
}

export function ratioText(a: Decimal | Scaled, b: Decimal | Scaled): Decimal | null {
  const x = typeof a === 'bigint' ? a : dec(a);
  const y = typeof b === 'bigint' ? b : dec(b);
  if (x === null || y === null || y === 0n) return null;
  const r = ratio(x, y);
  if (r === null) return null;
  return toFixedString(roundScaled(r, 2), 2);
}
