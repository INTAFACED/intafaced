import type { Principal } from '@intafaced/auth';
import { router, TRPCError } from '@intafaced/contracts/trpc';
import { mountRecord, type RefusalOf } from '@intafaced/contracts/procedure-mount';
import { VENUE_ACTION_RELEASE, VENUE_ACTION_SETTLE } from '@intafaced/contracts/trade-venue-action-procedures';
import { refusalOf as commonRefusalOf } from './order-labels-router.js';
import { UserVenueDoorError, type UserVenueDoor } from './user-venue-door.js';
import type { UserVenueRouter } from './venue-router.js';
import { venueChecks } from './venue-trade-clear.js';

const refusalOf: RefusalOf = (err) =>
  err instanceof UserVenueDoorError && err.code === 'trade.venue_action_unknown'
    ? { code: err.code, error: new TRPCError({ code: 'NOT_FOUND', message: err.message, cause: err }) }
    : commonRefusalOf(err);

export interface ActionDoors {
  doorOfAction(principal: Principal, actionKey: string): Promise<Pick<UserVenueDoor, 'releaseUnsent'>>;
  settle: UserVenueRouter['settle'];
}

export function venueActionRouter(venues: ActionDoors | null | undefined) {
  const connected = (): ActionDoors => {
    if (!venues) throw new UserVenueDoorError('no venue is connected on this deployment', 'trade.user_venue_off', 503);
    return venues;
  };
  return router({
    release: mountRecord(
      VENUE_ACTION_RELEASE,
      async ({ ctx, input }) =>
        (await connected().doorOfAction(ctx.principal, input.actionKey)).releaseUnsent(ctx.principal, input.actionKey),
      { refusalOf, checks: venueChecks },
    ),
    settle: mountRecord(VENUE_ACTION_SETTLE, async ({ ctx, input }) => connected().settle(ctx.principal, input.actionKey), {
      refusalOf,
      checks: venueChecks,
    }),
  });
}
