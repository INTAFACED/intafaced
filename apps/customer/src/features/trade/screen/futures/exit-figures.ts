import { netIfClosedAt, openingFeesOf } from '@intafaced/venue-contracts';
import { add, compare, dec, str, ZERO, type Scaled } from '../../../../data/decimal';
import type { VenueFill, VenueMarket, VenueOrder, VenuePosition, VenueUp } from '../../venue-api';

export function closeFeeBpsOf(market: Pick<VenueMarket, 'takerFeeBps'> | undefined, status: Pick<VenueUp, 'builder'>): Scaled | null {
  if (!market?.takerFeeBps.known || !status.builder) return null;
  const taker = dec(market.takerFeeBps.value);
  const ours = dec(status.builder.feeBps);
  return taker === null || ours === null ? null : add(taker, ours);
}

function openingFees(position: VenuePosition, fills: readonly VenueFill[]): Scaled | null {
  const size = dec(position.size);
  if (size === null) return null;
  const mine = fills
    .filter((f) => f.symbol === position.symbol)
    .map((f) => ({
      side: f.side,
      amount: dec(f.amount) ?? ZERO,
      venueFee: dec(f.venueFee) ?? ZERO,
      builderFee: dec(f.builderFee) ?? ZERO,
      filledAt: new Date(f.filledAt),
    }));
  return openingFeesOf({ side: position.side, size }, mine);
}

export type FeeBasis =
  | { readonly ok: true; readonly openingFees: Scaled; readonly closeFeeBps: Scaled }
  | { readonly ok: false; readonly missing: 'fees' | 'history' };

export function feeBasis(
  position: VenuePosition,
  fills: readonly VenueFill[],
  market: Pick<VenueMarket, 'takerFeeBps'> | undefined,
  status: Pick<VenueUp, 'builder'>,
): FeeBasis {
  const closeFeeBps = closeFeeBpsOf(market, status);
  if (closeFeeBps === null) return { ok: false, missing: 'fees' };
  const paid = openingFees(position, fills);
  if (paid === null) return { ok: false, missing: 'history' };
  return { ok: true, openingFees: paid, closeFeeBps };
}

/**
 * The net result of closing the position at a price, or only the slice of it given. A slice carries its share of the opening fees,
 * counted from what closed before it, so the slices of one position always add up to the whole of them.
 */
export function netAt(position: VenuePosition, price: string, basis: FeeBasis, slice?: { size: string; before: string }): string | null {
  if (!basis.ok) return null;
  const whole = dec(position.size);
  const entryPrice = dec(position.entryPrice);
  const at = dec(price);
  if (whole === null || entryPrice === null || at === null) return null;
  let size = whole;
  let openingFees = basis.openingFees;
  if (slice) {
    const part = dec(slice.size);
    const before = dec(slice.before);
    if (part === null || before === null || whole <= ZERO || part <= ZERO || before < ZERO || add(before, part) > whole) return null;
    const upTo = (closed: Scaled) => (basis.openingFees * closed) / whole;
    size = part;
    openingFees = upTo(add(before, part)) - upTo(before);
  }
  return str(netIfClosedAt({ side: position.side, size, entryPrice, openingFees, closeFeeBps: basis.closeFeeBps, price: at }));
}

export function rAt(net: string | null, riskNet: string | null): string | null {
  const n = dec(net);
  const r = dec(riskNet);
  if (n === null || r === null || r >= ZERO) return null;
  const hundredths = (n * 100n) / -r;
  const sign = hundredths < 0n ? '-' : '';
  const abs = hundredths < 0n ? -hundredths : hundredths;
  return `${sign}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
}

export function exitOf(
  position: Pick<VenuePosition, 'symbol' | 'side'>,
  orders: readonly VenueOrder[],
  role: 'stop_loss' | 'take_profit',
): VenueOrder | null {
  const against = position.side === 'long' ? 'sell' : 'buy';
  return (
    orders.find(
      (o) =>
        o.symbol === position.symbol &&
        o.side === against &&
        o.reduceOnly &&
        o.trigger?.state === 'waiting' &&
        o.trigger.role === role &&
        !!o.venueClientOrderId,
    ) ?? null
  );
}

const OPENING_STOPS = 'intafaced.desk.opening-stops.v1';
const keyOf = (owner: string, p: VenuePosition) => `${owner.toLowerCase()}:${p.symbol}:${p.side}:${p.entryPrice}:${p.size}`;

type Store = Pick<Storage, 'getItem' | 'setItem'>;
function readAll(store: Store | null): Record<string, string> {
  try {
    const raw = store?.getItem(OPENING_STOPS);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function openingStop(owner: string, position: VenuePosition, restingStop: string | null, store: Store | null): string | null {
  const all = readAll(store);
  const key = keyOf(owner, position);
  const kept = all[key];
  if (typeof kept === 'string' && dec(kept) !== null) return kept;
  if (restingStop === null) return null;
  try {
    store?.setItem(OPENING_STOPS, JSON.stringify({ ...all, [key]: restingStop }));
  } catch {}
  return restingStop;
}

export const samePrice = (a: string | null | undefined, b: string | null | undefined) => {
  const x = dec(a ?? null);
  const y = dec(b ?? null);
  return x !== null && y !== null && compare(x, y) === 0;
};
