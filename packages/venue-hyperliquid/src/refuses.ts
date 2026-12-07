import { USER_VENUE_READS, type UserVenueNotOffered, type UserVenueReadName } from '@intafaced/venue-contracts';
import { NOT_OFFERED } from './not-offered.js';
import { HyperliquidTestnetUserVenue } from './venue.js';

/**
 * Everything this adapter refuses `not_offered` before it signs or sends: each intent kind in `NOT_OFFERED`, and each
 * read in `USER_VENUE_READS` it has no method for (http-server.ts answers those 422 `not_offered`). Read from the code,
 * never written out, so the TEST simulator in strict real-venue mode, which refuses exactly this, cannot drift from it.
 */
export const HYPERLIQUID_NOT_OFFERED: UserVenueNotOffered = Object.freeze({
  intents: NOT_OFFERED,
  reads: Object.freeze(
    Object.keys(USER_VENUE_READS).filter(
      (name): name is UserVenueReadName =>
        Object.hasOwn(USER_VENUE_READS, name) && typeof Reflect.get(HyperliquidTestnetUserVenue.prototype, name) !== 'function',
    ),
  ),
});
