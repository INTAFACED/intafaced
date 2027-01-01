import type { VenueRefusal, VenueRefusalError } from '@intafaced/venue-contracts';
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

/** Says who stopped it: the venue, or our own service before anything was sent. */
export const refusedWords = (venue: string, what: string, { code, detail }: Pick<VenueRefusal, 'code' | 'detail'>): string =>
  code === 'never_sent' ? `${what} was not sent: ${detail}` : `${venue} refused ${what}: ${detail}`;

/** Nobody is on the other side of the book to hold the price of a market order to. */
export const noReferencePrice = (err: unknown): err is TradeError => err instanceof TradeError && err.code === 'trade.no_reference_price';

export function finalOrderRefusal(err: unknown): string | null {
  if (err instanceof UserVenueDoorError && FINAL_DOOR_CODES.has(err.code)) return err.message;
  if (noReferencePrice(err)) return err.message;
  return null;
}
