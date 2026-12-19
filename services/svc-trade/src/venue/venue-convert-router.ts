import { router, TRPCError } from '@intafaced/contracts/trpc';
import { mountRecord, type RefusalOf } from '@intafaced/contracts/procedure-mount';
import { VENUE_CONVERT_RESOLVE_UNANSWERED } from '@intafaced/contracts/trade-venue-convert-procedures';
import { UserVenueDoorError, type UserVenueDoor } from './user-venue-door.js';
import type { VenueConverts } from './venue-convert.js';
import { venueChecks } from './venue-trade-clear.js';

const STATUS: Partial<Record<UserVenueDoorError['code'], TRPCError['code']>> = {
  'trade.user_venue_off': 'SERVICE_UNAVAILABLE',
  'trade.venue_request_invalid': 'BAD_REQUEST',
  'trade.venue_action_unknown': 'NOT_FOUND',
};

const refusalOf: RefusalOf = (err) => {
  const code = err instanceof UserVenueDoorError ? STATUS[err.code] : undefined;
  if (!(err instanceof UserVenueDoorError) || code === undefined) return undefined;
  return { code: err.code, error: new TRPCError({ code, message: err.message, cause: err }) };
};

export function venueConvertRouter(
  door: Pick<UserVenueDoor, 'withdrawUnsent' | 'orderByKey'> | null | undefined,
  converts: VenueConverts | null | undefined,
) {
  return router({
    resolveUnanswered: mountRecord(
      VENUE_CONVERT_RESOLVE_UNANSWERED,
      ({ ctx, input }) => {
        if (!door || !converts) throw new UserVenueDoorError('no venue is connected on this deployment', 'trade.user_venue_off', 503);
        return converts.resolveUnanswered(door, ctx.principal, input.actionKey);
      },
      { refusalOf, checks: venueChecks },
    ),
  });
}
