import { router, TRPCError } from '@intafaced/contracts/trpc';
import { mountRecord, type RefusalOf } from '@intafaced/contracts/procedure-mount';
import { TRADE_SAY_OPEN, TRADE_SAY_READ } from '@intafaced/contracts/trade-say-procedures';
import { venueChecks } from '../venue/venue-trade-clear.js';
import { SayError, type SayReader } from './reader.js';

const STATUS: Record<SayError['code'], TRPCError['code']> = {
  'trade.say_unset': 'SERVICE_UNAVAILABLE',
  'trade.say_unavailable': 'SERVICE_UNAVAILABLE',
  'trade.say_day_limit': 'TOO_MANY_REQUESTS',
};
const refusalOf: RefusalOf = (err) =>
  err instanceof SayError
    ? { code: err.code, error: new TRPCError({ code: STATUS[err.code], message: err.message, cause: err }) }
    : undefined;

export function sayRouter(reader: Pick<SayReader, 'read'> | null | undefined) {
  return router({
    open: mountRecord(TRADE_SAY_OPEN, () => ({ open: reader !== null && reader !== undefined }), { refusalOf, checks: venueChecks }),
    read: mountRecord(
      TRADE_SAY_READ,
      ({ ctx, input }) => {
        if (!reader) throw new SayError('Reading a sentence in full is not set up here', 'trade.say_unset');
        return reader.read(ctx.principal.userId, input.text, input.facts);
      },
      { refusalOf, checks: venueChecks },
    ),
  });
}
