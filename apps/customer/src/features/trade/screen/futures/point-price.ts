import { add, compare, dec, fractionDigits, str, sub, ZERO, type Scaled } from '../../../../data/decimal';
import type { VenueOrder, VenuePosition } from '../../venue-api';
import { closableSize, restingExits, samePrice } from './exit-figures';
import { exitWrongSide } from './venue-protect-logic';

/** What an exit order would do at a price: take the profit side of the market, or guard the losing side of it. */
export type PointedSide = 'target' | 'stop';
export type TakeShare = 'rest' | 'half';

const entrySide = (position: Pick<VenuePosition, 'side'>) => (position.side === 'long' ? 'buy' : 'sell');

/** Null at the market price itself, or while either price can't be read: no exit can rest there. */
export function sideAt(position: Pick<VenuePosition, 'side'>, price: string, mark: string | null): PointedSide | null {
  if (mark === null || dec(price) === null || dec(mark) === null || samePrice(price, mark)) return null;
  return exitWrongSide(entrySide(position), 'take_profit', price, mark) ? 'stop' : 'target';
}

const floorTo = (value: Scaled, lot: Scaled): Scaled => (value / lot) * lot;

/**
 * How much a new target at this price can take. 'rest' is what no target covers yet. 'half' is half the position, down to
 * the market's step: null when it says nothing the rest doesn't, or when earlier targets leave less than that by then.
 */
export function targetSize(
  position: Pick<VenuePosition, 'symbol' | 'side' | 'size'>,
  orders: readonly VenueOrder[],
  { price, share, lot: step }: { price: string; share: TakeShare; lot: string },
): string | null {
  const whole = dec(position.size);
  const lot = dec(step);
  if (whole === null || lot === null || whole <= ZERO || lot <= ZERO || fractionDigits(step) === null) return null;
  const targets = restingExits(position, orders, 'take_profit');
  const sizeOf = (order: VenueOrder) => dec(closableSize(order, position)) ?? ZERO;
  const covered = targets.reduce((sum, order) => add(sum, sizeOf(order)), ZERO);
  const rest = covered >= whole ? ZERO : sub(whole, covered);
  if (share === 'rest') return rest > ZERO ? str(rest) : null;
  const half = floorTo(whole / 2n, lot);
  const metFirst = (order: VenueOrder) => {
    const at = order.trigger?.price;
    return at !== undefined && (samePrice(at, price) || !exitWrongSide(entrySide(position), 'take_profit', price, at));
  };
  const takenBefore = targets.filter(metFirst).reduce((sum, order) => add(sum, sizeOf(order)), ZERO);
  const roomHere = rest >= half || targets.length === 1;
  return half > ZERO && half !== rest && roomHere && add(takenBefore, half) <= whole ? str(half) : null;
}

export type Pointed =
  | { readonly does: 'move'; readonly order: VenueOrder }
  | { readonly does: 'place'; readonly size: string }
  | { readonly does: 'nothing'; readonly set: number };

/** One press at this price: move the one exit that rests on that side, set a new one, or neither when several are set. */
export function pointedExit(
  position: VenuePosition,
  orders: readonly VenueOrder[],
  side: PointedSide,
  at: { price: string; lot: string },
): Pointed {
  const set = restingExits(position, orders, side === 'target' ? 'take_profit' : 'stop_loss');
  const rest = side === 'target' ? targetSize(position, orders, { ...at, share: 'rest' }) : set.length === 0 ? position.size : null;
  if (rest !== null) return { does: 'place', size: rest };
  const only = set.length === 1 ? set[0]! : null;
  return only?.venueClientOrderId ? { does: 'move', order: only } : { does: 'nothing', set: set.length };
}

/** The exit of that kind the market meets first on its way to a price, and before it. */
export function firstExit(
  position: Pick<VenuePosition, 'symbol' | 'side'>,
  orders: readonly VenueOrder[],
  side: PointedSide,
  { price, mark }: { price: string; mark: string | null },
): VenueOrder | null {
  const [from, to] = [dec(mark), dec(price)];
  if (from === null || to === null) return null;
  const away = (at: Scaled) => (to > from ? sub(at, from) : sub(from, at));
  const wayTo = (order: VenueOrder) => away(dec(order.trigger?.price) ?? from);
  return (
    restingExits(position, orders, side === 'target' ? 'take_profit' : 'stop_loss')
      .filter((order) => wayTo(order) > ZERO && wayTo(order) < away(to))
      .sort((a, b) => compare(wayTo(a), wayTo(b)))[0] ?? null
  );
}
