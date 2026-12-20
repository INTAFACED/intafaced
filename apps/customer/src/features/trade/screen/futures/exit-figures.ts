import { netIfClosedAt, openingOf } from '@intafaced/venue-contracts';
import { add, compare, dec, str, ZERO, type Scaled } from '../../../../data/decimal';
import type { VenueFill, VenueMarket, VenueOrder, VenuePosition, VenueUp } from '../../venue-api';

export function closeFeeBpsOf(market: Pick<VenueMarket, 'takerFeeBps'> | undefined, status: Pick<VenueUp, 'builder'>): Scaled | null {
  if (!market?.takerFeeBps.known || !status.builder) return null;
  const taker = dec(market.takerFeeBps.value);
  const ours = dec(status.builder.feeBps);
  return taker === null || ours === null ? null : add(taker, ours);
}

function opening(position: VenuePosition, fills: readonly VenueFill[]): { fees: Scaled; trade: string | null } | null {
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
  const found = openingOf({ side: position.side, size }, mine);
  return found && { fees: found.fees, trade: found.openedAt?.toISOString() ?? null };
}

export type FeeBasis =
  | { readonly ok: true; readonly openingFees: Scaled; readonly closeFeeBps: Scaled; readonly trade: string | null }
  | { readonly ok: false; readonly missing: 'fees' | 'history' };

export function feeBasis(
  position: VenuePosition,
  fills: readonly VenueFill[],
  market: Pick<VenueMarket, 'takerFeeBps'> | undefined,
  status: Pick<VenueUp, 'builder'>,
): FeeBasis {
  const closeFeeBps = closeFeeBpsOf(market, status);
  if (closeFeeBps === null) return { ok: false, missing: 'fees' };
  const paid = opening(position, fills);
  if (paid === null) return { ok: false, missing: 'history' };
  return { ok: true, openingFees: paid.fees, closeFeeBps, trade: paid.trade };
}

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

/** What an exit can close: the size it rests for, never more than the position. Null when either size can't be read. A new stop from the entry closes the whole position. */
export function closableSize(order: Pick<VenueOrder, 'remaining'> | null, position: Pick<VenuePosition, 'size'>): string | null {
  const whole = dec(position.size);
  if (whole === null || whole <= ZERO) return null;
  if (!order) return str(whole);
  const rests = dec(order.remaining);
  if (rests === null || rests <= ZERO) return null;
  return str(rests < whole ? rests : whole);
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

// One entry per owner and market, for the trade open there now. A trade is named by the fill that opened it, so a
// position closed and opened again at the same price and size starts with no opening stop of an earlier trade.
const OPENING_STOPS = 'intafaced.desk.opening-stops.v2';
const RETIRED = 'intafaced.desk.opening-stops.v1';
type Kept = { readonly trade: string; readonly stop: string };

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
function readAll(store: Store | null): Record<string, Kept> {
  try {
    const raw = store?.getItem(OPENING_STOPS);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, Kept>) : {};
  } catch {
    return {};
  }
}

/** The first stop seen resting in this trade: the risk an R multiple is counted against. Null when the trade can't be named. */
export function openingStop(
  owner: string,
  position: VenuePosition,
  trade: string | null,
  restingStop: string | null,
  store: Store | null,
): string | null {
  if (trade === null) return null;
  const all = readAll(store);
  const key = JSON.stringify([owner.toLowerCase(), position.symbol]);
  const tradeKey = JSON.stringify([position.side, position.entryPrice, position.size, trade]);
  const kept = all[key];
  if (kept?.trade === tradeKey && typeof kept.stop === 'string' && dec(kept.stop) !== null) return kept.stop;
  if (restingStop === null) return null;
  try {
    store?.setItem(OPENING_STOPS, JSON.stringify({ ...all, [key]: { trade: tradeKey, stop: restingStop } }));
    store?.removeItem(RETIRED);
  } catch {}
  return restingStop;
}

export const samePrice = (a: string | null | undefined, b: string | null | undefined) => {
  const x = dec(a ?? null);
  const y = dec(b ?? null);
  return x !== null && y !== null && compare(x, y) === 0;
};
