import { router, TRPCError } from '@intafaced/contracts/trpc';
import { mountRecord, type RefusalOf } from '@intafaced/contracts/procedure-mount';
import { WALK_AWAY_START } from '@intafaced/contracts/trade-walk-away-procedures';
import { venueChecks } from './venue-trade-clear.js';
import { WalkAwayError, type WalkAways, type WalkAwayErrorCode } from './walk-away.js';

const STATUS: Record<WalkAwayErrorCode, TRPCError['code']> = {
  'trade.walk_away_unavailable': 'SERVICE_UNAVAILABLE',
  'trade.walk_away_request_invalid': 'BAD_REQUEST',
};
const refusalOf: RefusalOf = (err) =>
  err instanceof WalkAwayError
    ? { code: err.code, error: new TRPCError({ code: STATUS[err.code], message: err.message, cause: err }) }
    : undefined;

export function walkAwayRouter(walkAways: Pick<WalkAways, 'start'> | null | undefined) {
  return router({
    start: mountRecord(
      WALK_AWAY_START,
      async ({ ctx, input }) => {
        if (!walkAways)
          throw new WalkAwayError('Walking away reads your own venue account, and no venue is connected', 'trade.walk_away_unavailable');
        return walkAways.start(ctx.principal, input);
      },
      { refusalOf, checks: venueChecks },
    ),
  });
}
