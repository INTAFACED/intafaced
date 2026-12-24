import { router } from '@intafaced/contracts/trpc';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { VENUE_OWN_ACTIONS_LIST } from '@intafaced/contracts/trade-venue-own-actions-procedures';
import { refusalOf } from './order-labels-router.js';
import { UserVenueDoorError, type UserVenueDoor } from './user-venue-door.js';
import { venueChecks } from './venue-trade-clear.js';

export function venueOwnActionsRouter(door: Pick<UserVenueDoor, 'ownActionsOf'> | null | undefined) {
  return router({
    list: mountRecord(
      VENUE_OWN_ACTIONS_LIST,
      ({ ctx, input }) => {
        if (!door) throw new UserVenueDoorError('no venue is connected on this deployment', 'trade.user_venue_off', 503);
        return door.ownActionsOf(ctx.principal, input);
      },
      { refusalOf, checks: venueChecks },
    ),
  });
}
