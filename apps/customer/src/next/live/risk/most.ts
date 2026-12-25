/**
 * The most that can go with one trade, in one answer for the warning about a missing stop, the risk list and every review of a stop. The exchange closes the
 * trade by force there and may keep all that stands behind it: its own margin, or with a shared one all that the account has.
 */
import { add, dec, ZERO, type Scaled, SCALE } from '../../../data/decimal';
import { moveBy, moveOnly, type HurtAccount, type Move } from '../../../features/trade/risk/hurt';
import { liquidationDistance } from '../../../features/trade/screen/futures/position-urgency';
import type { VenuePosition } from '../../../features/trade/venue-api';

/** A little past the liquidation price, so that rounding never leaves the price just before it. */
const OVER = SCALE / 100n;

export const against = (one: VenuePosition, share: Scaled): Scaled => (one.side === 'long' ? -share : share);
export const only =
  (one: VenuePosition, share: Scaled): Move =>
  (market) =>
    market === one.symbol ? against(one, share) : null;

/** What a move costs, by itself with no stop on the way, and with `stops` each of them filled at its price. Null: nobody can tell what goes with it. */
export function costs(account: HurtAccount, move: Move, stops = false): Scaled | null {
  const { change, unknown } = moveBy(stops ? account : { ...account, orders: [], protections: [] }, move);
  return unknown.length > 0 ? null : -dec(change)!;
}

/** What a single-market move costs, by itself with no stop on the way, and with `stops` each of them filled at its price. Null: nobody can tell what goes with it. */
export function costsOnly(account: HurtAccount, one: VenuePosition, share: Scaled, stops = false): Scaled | null {
  const { change, unknown } = moveOnly(account, one.symbol, against(one, share), stops);
  return unknown.length > 0 ? null : -change;
}

/** The most this trade can take, with no stop of it in the way unless `stops`. `far`: how far the price is from the forced close, as a share. Null: not known. */
export function mostOf(
  account: HurtAccount,
  one: VenuePosition,
  far: Scaled | null = dec(liquidationDistance(one)),
  stops = false,
): Scaled | null {
  return far === null ? null : costsOnly(account, one, add(far > ZERO ? far : ZERO, OVER), stops);
}
