import { netIfClosedAt, openingOf } from '@intafaced/venue-contracts';
import { add, compare, dec, str, ZERO, type Scaled } from '../../../../data/decimal';
import type { VenueFill, VenueMarket, VenueOrder, VenuePosition, VenueUp } from '../../venue-api';

const withOurs = (rate: VenueMarket['takerFeeBps'] | undefined, status: Pick<VenueUp, 'builder'>): Scaled | null => {
  if (!rate?.known || !status.builder) return null;
  const theirs = dec(rate.value);
  const ours = dec(status.builder.feeBps);
  return theirs === null || ours === null ? null : add(theirs, ours);
};
export function closeFeeBpsOf(market: Pick<VenueMarket, 'takerFeeBps'> | undefined, status: Pick<VenueUp, 'builder'>): Scaled | null {
  return withOurs(market?.takerFeeBps, status);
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
      ...(dec(f.positionBefore ?? null) === null ? {} : { positionBefore: dec(f.positionBefore!)! }),
    }));
  const found = openingOf({ side: position.side, size }, mine);
  return found && { fees: found.fees, trade: found.openedAt?.toISOString() ?? null };
}

export type FeeBasis =
  | {
      readonly ok: true;
      readonly openingFees: Scaled;
      readonly closeFeeBps: Scaled;
      /** What an order pays that rested on the book. Absent when the venue's rate for it isn't known: then the higher one counts. */
      readonly restingFeeBps?: Scaled | undefined;
      readonly trade: string | null;
    }
  | { readonly ok: false; readonly missing: 'fees' | 'history' };

export function feeBasis(
  position: VenuePosition,
  fills: readonly VenueFill[],
  market: (Pick<VenueMarket, 'takerFeeBps'> & Partial<Pick<VenueMarket, 'makerFeeBps'>>) | undefined,
  status: Pick<VenueUp, 'builder'>,
): FeeBasis {
  const closeFeeBps = closeFeeBpsOf(market, status);
  if (closeFeeBps === null) return { ok: false, missing: 'fees' };
  const paid = opening(position, fills);
  if (paid === null) return { ok: false, missing: 'history' };
  const restingFeeBps = withOurs(market?.makerFeeBps, status) ?? undefined;
  return { ok: true, openingFees: paid.fees, closeFeeBps, restingFeeBps, trade: paid.trade };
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

export function closableSize(order: Pick<VenueOrder, 'remaining'> | null, position: Pick<VenuePosition, 'size'>): string | null {
  const whole = dec(position.size);
  if (whole === null || whole <= ZERO) return null;
  if (!order) return str(whole);
  const rests = dec(order.remaining);
  if (rests === null || rests <= ZERO) return null;
  return str(rests < whole ? rests : whole);
}

export const guardsNow = (order: Pick<VenueOrder, 'trigger' | 'waitsForEntry'>): boolean =>
  order.trigger?.state === 'waiting' && order.waitsForEntry !== true;

/**
 * What a stop is worth when the price falls fast. Only `counts` protects: it closes at the market, lives at the exchange, and its price
 * comes before the liquidation. `unsure`: the exchange doesn't say where the liquidation is, so nobody can tell which comes first.
 */
export type StopWorth = 'counts' | 'late' | 'limit' | 'server' | 'unsure';

/**
 * Whether the exchange closes a position by force before the price gets to its stop, for a long and a short. At one and the same price
 * force comes first. Null: nobody knows, because the exchange doesn't say where the liquidation is or the stop has no price.
 */
export function liquidatedFirst(
  { side, liquidationPrice: end }: Pick<VenuePosition, 'side' | 'liquidationPrice'>,
  price: string | null | undefined,
): boolean | null {
  if (!end.known) return end.none ? false : null;
  const [stop, out] = [dec(price), dec(end.value)];
  if (stop === null || out === null) return null;
  return side === 'long' ? stop <= out : stop >= out;
}

/** A stop that protects nothing, because the exchange closes the position first. An unread liquidation price says nothing either way. */
export const lateStop = (position: Pick<VenuePosition, 'side' | 'liquidationPrice'>, price: string | null | undefined): boolean =>
  liquidatedFirst(position, price) === true;

/** The one judgement of a stop that waits at the exchange: every count of stops goes by it. */
export function stopWorth(
  position: Pick<VenuePosition, 'side' | 'liquidationPrice'>,
  order: Pick<VenueOrder, 'type' | 'trigger'>,
): Exclude<StopWorth, 'server'> {
  if (/limit/i.test(order.type)) return 'limit';
  const late = liquidatedFirst(position, order.trigger?.price);
  return late === null ? 'unsure' : late ? 'late' : 'counts';
}

export const restingExits = (
  position: Pick<VenuePosition, 'symbol' | 'side'>,
  orders: readonly VenueOrder[],
  role: 'stop_loss' | 'take_profit',
) =>
  orders.filter(
    (o) =>
      o.symbol === position.symbol &&
      o.side === (position.side === 'long' ? 'sell' : 'buy') &&
      o.reduceOnly &&
      guardsNow(o) &&
      o.trigger?.role === role,
  );

export function exitOf(
  position: Pick<VenuePosition, 'symbol' | 'side'>,
  orders: readonly VenueOrder[],
  role: 'stop_loss' | 'take_profit',
): VenueOrder | null {
  return restingExits(position, orders, role).find((o) => !!o.venueClientOrderId) ?? null;
}

export const samePrice = (a: string | null | undefined, b: string | null | undefined) => {
  const x = dec(a ?? null);
  const y = dec(b ?? null);
  return x !== null && y !== null && compare(x, y) === 0;
};
