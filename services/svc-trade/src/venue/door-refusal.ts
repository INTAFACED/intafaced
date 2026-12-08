import { TradeError } from '../spot/types.js';
import { UserVenueDoorError, type UserVenueDoorCode } from './user-venue-door.js';

/**
 * The one way an engine that sends orders on the person's venue account (spot stops and OCOs, the venue TWAP, the grid)
 * tells our own door's final refusal of a new order from a passing one.
 *
 * Final: our listing, routing state, delisting date or largest routed order refuses the order, or a market order has no
 * best price to be bounded by the owner's protection. Nothing was prepared or sent, and sending the same order again on
 * the next pass is refused the same way until a person changes our own records, so the engine ends what it was doing as
 * failed, with these words. `trade.venue_market_not_open` is passing: the market opens at a time it names.
 *
 * Passing: every other error, rethrown by the caller so its pass is tried again under the same key.
 */
const FINAL_DOOR_CODES: ReadonlySet<UserVenueDoorCode> = new Set<UserVenueDoorCode>([
  'trade.venue_market_not_listed',
  'trade.venue_routing_stopped',
  'trade.venue_market_delisted',
  'trade.venue_routing_close_only',
  'trade.venue_order_above_limit',
  'trade.equity_licence_unset',
]);

/** The refusal's words when `err` is our own door's final refusal of a new order; null for anything else. */
export function finalOrderRefusal(err: unknown): string | null {
  if (err instanceof UserVenueDoorError && FINAL_DOOR_CODES.has(err.code)) return err.message;
  if (err instanceof TradeError && err.code === 'trade.no_reference_price') return err.message;
  return null;
}
