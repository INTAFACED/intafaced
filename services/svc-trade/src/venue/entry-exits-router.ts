/**
 * `trade.entryExits.list`: the stops and targets held for the person's resting entries (entry-exits.ts), from our record
 * only. The door is a record (`@intafaced/contracts/trade-entry-exits-procedures`). With the user-venue door off it answers
 * 503 `trade.user_venue_off`.
 */
import { router } from '@intafaced/contracts/trpc';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { ENTRY_EXITS_LIST } from '@intafaced/contracts/trade-entry-exits-procedures';
import type { VenueEntryExits } from './entry-exits.js';
import { refusalOf } from './order-labels-router.js';
import { UserVenueDoorError } from './user-venue-door.js';
import { venueChecks } from './venue-trade-clear.js';

export function entryExitsRouter(exits: Pick<VenueEntryExits, 'list'> | null | undefined) {
  return router({
    list: mountRecord(
      ENTRY_EXITS_LIST,
      ({ ctx, input }) => {
        if (!exits) throw new UserVenueDoorError('no venue is connected on this deployment', 'trade.user_venue_off', 503);
        return exits.list(ctx.principal, input.owner);
      },
      { refusalOf, checks: venueChecks },
    ),
  });
}
