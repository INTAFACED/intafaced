import type { VenueRefusalError } from '@intafaced/venue-contracts';
import { TradeError } from '../spot/types.js';
import { UserVenueDoorError, type UserVenueDoorCode } from './user-venue-door.js';

const FINAL_DOOR_CODES: ReadonlySet<UserVenueDoorCode> = new Set<UserVenueDoorCode>([
  'trade.venue_market_not_listed',
  'trade.venue_routing_stopped',
  'trade.venue_market_delisted',
  'trade.venue_routing_close_only',
  'trade.venue_order_above_limit',
  'trade.equity_licence_unset',
]);

export const venueNotAsked = (err: VenueRefusalError): boolean => err.refusal.code === 'venue_down';

export function finalOrderRefusal(err: unknown): string | null {
  if (err instanceof UserVenueDoorError && FINAL_DOOR_CODES.has(err.code)) return err.message;
  if (err instanceof TradeError && err.code === 'trade.no_reference_price') return err.message;
  return null;
}
