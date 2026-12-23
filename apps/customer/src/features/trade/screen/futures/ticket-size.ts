import { formatAmount, parseAmount } from '../../../../shared/money';

const ONE = parseAmount('1');
const BPS = parseAmount('10000');
const HUNDRED = parseAmount('100');
const ROUNDING_LOTS = 3;

export function amountOrNull(value: string | null): bigint | null {
  if (value === null || value.trim() === '') return null;
  try {
    return parseAmount(value.trim());
  } catch {
    return null;
  }
}

const upDiv = (a: bigint, b: bigint) => (a + b - 1n) / b;

export function largestSize(input: {
  free: string | null;
  price: string | null;
  leverage: string | null;
  feeBps: string | null;
  lot: string;
  reduceOnly: boolean;
  against: string | null;
  costOf: (size: string) => string | null;
}): string | null {
  const lot = amountOrNull(input.lot);
  const against = amountOrNull(input.against) ?? 0n;
  if (lot === null || lot <= 0n) return null;
  const wholeLots = (size: bigint) => (size / lot) * lot;
  if (input.reduceOnly) return formatAmount(wholeLots(against));
  const free = amountOrNull(input.free);
  const price = amountOrNull(input.price);
  const leverage = amountOrNull(input.leverage);
  const feeBps = amountOrNull(input.feeBps);
  if (free === null || price === null || leverage === null || feeBps === null || price <= 0n || leverage <= 0n) return null;
  const margin = upDiv(price * ONE, leverage);
  const fee = upDiv(price * feeBps, BPS);
  const affordable = ((free > 0n ? free * ONE : 0n) + against * margin) / (margin + fee);
  const closesFree = wholeLots(against);
  let size = wholeLots(affordable);
  for (let tries = 0; tries < ROUNDING_LOTS && size > closesFree; tries += 1) {
    const cost = amountOrNull(input.costOf(formatAmount(size)));
    if (cost === null) return null;
    if (cost <= free) break;
    size -= lot;
  }
  return formatAmount(size > closesFree ? size : closesFree);
}

export type ShareSize =
  | { readonly ok: true; readonly size: string }
  | { readonly ok: false; readonly reason: 'no_share' | 'over_all' | 'unread' | 'none' | 'below_lot' };

export function sizeOfShare(share: string, largest: string | null, lot: string): ShareSize {
  const part = amountOrNull(share);
  if (part === null || part <= 0n) return { ok: false, reason: 'no_share' };
  if (part > HUNDRED) return { ok: false, reason: 'over_all' };
  const all = amountOrNull(largest);
  if (all === null) return { ok: false, reason: 'unread' };
  if (all === 0n) return { ok: false, reason: 'none' };
  const step = parseAmount(lot.trim());
  const size = ((all * part) / HUNDRED / step) * step;
  return size > 0n ? { ok: true, size: formatAmount(size) } : { ok: false, reason: 'below_lot' };
}

export function shareOfSize(size: string, largest: string | null): string | null {
  const part = amountOrNull(size);
  const all = amountOrNull(largest);
  if (part === null || all === null || part <= 0n || all <= 0n) return null;
  const nearest = (part * 10_000n + all / 2n) / all;
  const hundredths = part < all && nearest === 10_000n ? 9_999n : nearest;
  return formatAmount((hundredths * ONE) / 100n);
}

export function toCents(value: string): string {
  const units = parseAmount(value);
  const cent = ONE / 100n;
  return units < cent ? value : formatAmount(((units + cent / 2n) / cent) * cent);
}

export function nearestStep(value: string, step: string, how: 'down' | 'near'): string {
  const units = parseAmount(value.trim());
  const size = parseAmount(step.trim());
  if (size <= 0n) return value;
  const steps = how === 'down' ? units / size : (units + size / 2n) / size;
  return formatAmount((steps > 0n ? steps : 1n) * size);
}
