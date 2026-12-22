import { router, TRPCError } from '@intafaced/contracts/trpc';
import { mountRecord, type RefusalOf } from '@intafaced/contracts/procedure-mount';
import { VENUE_ACTION_SETTLE } from '@intafaced/contracts/trade-venue-action-procedures';
import { refusalOf as commonRefusalOf } from './order-labels-router.js';
import { UserVenueDoorError, type UserVenueDoor } from './user-venue-door.js';
import { venueChecks } from './venue-trade-clear.js';

const refusalOf: RefusalOf = (err) =>
  err instanceof UserVenueDoorError && err.code === 'trade.venue_action_unknown'
    ? { code: err.code, error: new TRPCError({ code: 'NOT_FOUND', message: err.message, cause: err }) }
    : commonRefusalOf(err);

export function venueActionRouter(door: Pick<UserVenueDoor, 'settleUnanswered'> | null | undefined) {
  return router({
    settle: mountRecord(
      VENUE_ACTION_SETTLE,
      ({ ctx, input }) => {
        if (!door) throw new UserVenueDoorError('no venue is connected on this deployment', 'trade.user_venue_off', 503);
        return door.settleUnanswered(ctx.principal, input.actionKey);
      },
      { refusalOf, checks: venueChecks },
    ),
  });
}
