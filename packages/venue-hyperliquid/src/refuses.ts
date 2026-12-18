import { USER_VENUE_READS, type UserVenueNotOffered, type UserVenueReadName } from '@intafaced/venue-contracts';
import { NOT_OFFERED } from './not-offered.js';
import { HyperliquidTestnetUserVenue } from './venue.js';

export const HYPERLIQUID_NOT_OFFERED: UserVenueNotOffered = Object.freeze({
  intents: NOT_OFFERED,
  reads: Object.freeze(
    Object.keys(USER_VENUE_READS).filter(
      (name): name is UserVenueReadName =>
        Object.hasOwn(USER_VENUE_READS, name) && typeof Reflect.get(HyperliquidTestnetUserVenue.prototype, name) !== 'function',
    ),
  ),
});
