import { formatAmount, parseAmount } from '../../../../shared/money';

const parse = (value: string): bigint | null => {
  try {
    return parseAmount(value.trim());
  } catch {
    return null;
  }
};

function tickPlaces(tick: string): number {
  const dot = tick.indexOf('.');
  return dot < 0 ? 0 : tick.length - dot - 1;
}

export function snapToTick(price: number, tick: string): string | null {
  const step = parse(tick);
  if (step === null || step <= 0n || !Number.isFinite(price) || price <= 0) return null;
  const places = tickPlaces(tick);
  const read = parse(price.toFixed(Math.min(places + 1, 18)));
  if (read === null) return null;
  const snapped = ((read + step / 2n) / step) * step;
  if (snapped <= 0n) return null;
  return fixed(snapped, places);
}

function fixed(value: bigint, places: number): string {
  const text = formatAmount(value);
  if (places === 0) return text.split('.')[0]!;
  const [whole, frac = ''] = text.split('.');
  return `${whole}.${frac.padEnd(places, '0').slice(0, places)}`;
}

export function onTick(price: string, tick: string): boolean {
  const value = parse(price);
  const step = parse(tick);
  return value !== null && step !== null && step > 0n && value > 0n && value % step === 0n;
}

export type ProtectionCheck =
  | { kind: 'unset' }
  | { kind: 'no-reference' }
  | { kind: 'within'; distance: string; limit: string }
  | { kind: 'beyond'; distance: string; limit: string };

function bpsText(bps: bigint): string {
  const whole = bps / 100n;
  const frac = (bps % 100n).toString().padStart(2, '0');
  return `${whole}.${frac}%`;
}

export function protectionCheck(price: string, last: string | null, limitBps: number | null): ProtectionCheck {
  if (limitBps === null) return { kind: 'unset' };
  const to = parse(price);
  const from = last === null ? null : parse(last);
  if (to === null || from === null || from <= 0n) return { kind: 'no-reference' };
  const gap = to > from ? to - from : from - to;
  const distance = (gap * 10_000n + from - 1n) / from;
  const limit = BigInt(limitBps);
  return {
    kind: distance > limit ? 'beyond' : 'within',
    distance: bpsText(distance),
    limit: bpsText(limit),
  };
}

export function samePrice(a: string, b: string): boolean {
  const x = parse(a);
  const y = parse(b);
  return x !== null && y !== null && x === y;
}
