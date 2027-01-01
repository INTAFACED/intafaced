import { router, TRPCError } from '@intafaced/contracts/trpc';
import { mountRecord, type RefusalOf } from '@intafaced/contracts/procedure-mount';
import { TRADE_LIMIT_GET, TRADE_LIMIT_OFF, TRADE_LIMIT_SET } from '@intafaced/contracts/trade-limit-procedures';
import { VenueRefusalError } from '@intafaced/venue-contracts';
import { TradeLimitError, type VenueTradeLimits } from './trade-limit.js';
import { isVenueAwayError } from './venue-capabilities.js';
import { venueChecks } from './venue-trade-clear.js';

const STATUS: Record<TradeLimitError['code'], TRPCError['code']> = {
  'trade.trade_limit_unavailable': 'SERVICE_UNAVAILABLE',
  'trade.trade_limit_request_invalid': 'BAD_REQUEST',
  'trade.trade_limit_field_invalid': 'BAD_REQUEST',
};

const refusalOf: RefusalOf = (err) => {
  const e =
    err instanceof TradeLimitError
      ? err
      : err instanceof VenueRefusalError
        ? new TradeLimitError(
            err.refusal.detail,
            isVenueAwayError(err) ? 'trade.trade_limit_unavailable' : 'trade.trade_limit_request_invalid',
          )
        : undefined;
  return e ? { code: e.code, error: new TRPCError({ code: STATUS[e.code], message: e.message, cause: e }) } : undefined;
};

const guards = { refusalOf, checks: venueChecks };

export function tradeLimitRouter(limits: VenueTradeLimits | null | undefined) {
  const call = async <T>(fn: (l: VenueTradeLimits) => Promise<T>): Promise<T> => {
    if (!limits)
      throw new TradeLimitError('A trade limit reads your own venue account, and no venue is connected', 'trade.trade_limit_unavailable');
    return fn(limits);
  };
  return router({
    get: mountRecord(TRADE_LIMIT_GET, ({ ctx, input }) => call((l) => l.get(ctx.principal, input.owner)), guards),
    set: mountRecord(TRADE_LIMIT_SET, ({ ctx, input }) => call((l) => l.set(ctx.principal, input)), guards),
    off: mountRecord(TRADE_LIMIT_OFF, ({ ctx, input }) => call((l) => l.off(ctx.principal, input.owner)), guards),
  });
}
