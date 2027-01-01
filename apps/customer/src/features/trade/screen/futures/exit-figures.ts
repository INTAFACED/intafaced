import { forcedFirst, netIfClosedAt, standsAsExit, stopWorth as worthOfStop, type StopWorth } from '@intafaced/venue-contracts';
import { add, compare, dec, str, ZERO, type Scaled } from '../../../../data/decimal';
import type { VenueOrder, VenuePosition } from '../../venue-api';

export type FeeBasis =
  | {
      readonly ok: true;
      readonly openingFees: Scaled;
      readonly closeFeeBps: Scaled;
      /** What an order pays that rested on the book. Absent when the venue's rate for it isn't known: then the higher one counts. */
      readonly restingFeeBps?: Scaled | undefined;
      /** What the part pays that no order closes on the way. Absent: it counts as closed there, so the same as a close. Zero: it stays open. */
      readonly staysFeeBps?: Scaled;
      readonly trade: string | null;
    }
  | { readonly ok: false; readonly missing: 'fees' | 'history' };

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

/** Where the exchange closes a position by force, as `venue-contracts/cover.ts` reads it. `none`: no price does. Null: it doesn't say. */
export const endOf = ({ liquidationPrice: end }: Pick<VenuePosition, 'liquidationPrice'>): Scaled | 'none' | null =>
  end.known ? dec(end.value) : end.none ? 'none' : null;

/**
 * Whether the exchange closes a position by force before the price gets to its stop, for a long and a short. At one and the same price
 * force comes first. Null: nobody knows, because the exchange doesn't say where the liquidation is or the stop has no price.
 */
export function liquidatedFirst(
  position: Pick<VenuePosition, 'side' | 'liquidationPrice'>,
  price: string | null | undefined,
): boolean | null {
  const stop = dec(price);
  return stop === null ? null : forcedFirst({ side: position.side, end: endOf(position) }, stop);
}

/** A stop that protects nothing, because the exchange closes the position first. An unread liquidation price says nothing either way. */
export const lateStop = (position: Pick<VenuePosition, 'side' | 'liquidationPrice'>, price: string | null | undefined): boolean =>
  liquidatedFirst(position, price) === true;

/** The one judgement of a stop that waits at the exchange: every count of stops goes by it. */
export function stopWorth(
  position: Pick<VenuePosition, 'side' | 'liquidationPrice'>,
  order: Pick<VenueOrder, 'type' | 'trigger'>,
): Exclude<StopWorth, 'server'> {
  const trigger = dec(order.trigger?.price);
  const limit = /limit/i.test(order.type);
  if (trigger === null) return limit ? 'limit' : 'unsure';
  return worthOfStop({ side: position.side, end: endOf(position) }, { trigger, limit }) as Exclude<StopWorth, 'server'>;
}

export const restingExits = (
  position: Pick<VenuePosition, 'symbol' | 'side'>,
  orders: readonly VenueOrder[],
  role: 'stop_loss' | 'take_profit',
) => orders.filter((o) => standsAsExit(position, o, role));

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
