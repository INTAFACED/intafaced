import { router, TRPCError } from '@intafaced/contracts/trpc';
import { mountRecord, type RefusalOf } from '@intafaced/contracts/procedure-mount';
import { COOL_DOWN_GET, COOL_DOWN_HOLD, COOL_DOWN_OFF, COOL_DOWN_SET } from '@intafaced/contracts/trade-cool-down-procedures';
import { VenueRefusalError } from '@intafaced/venue-contracts';
import { CoolDownError, type VenueCoolDowns } from './cool-down.js';
import { isVenueAwayError } from './venue-capabilities.js';
import { venueChecks } from './venue-trade-clear.js';

const STATUS: Record<CoolDownError['code'], TRPCError['code']> = {
  'trade.cool_down_unavailable': 'SERVICE_UNAVAILABLE',
  'trade.cool_down_request_invalid': 'BAD_REQUEST',
  'trade.cool_down_field_invalid': 'BAD_REQUEST',
};

const refusalOf: RefusalOf = (err) => {
  const e =
    err instanceof CoolDownError
      ? err
      : err instanceof VenueRefusalError
        ? new CoolDownError(err.refusal.detail, isVenueAwayError(err) ? 'trade.cool_down_unavailable' : 'trade.cool_down_request_invalid')
        : undefined;
  return e ? { code: e.code, error: new TRPCError({ code: STATUS[e.code], message: e.message, cause: e }) } : undefined;
};

const guards = { refusalOf, checks: venueChecks };

export function coolDownRouter(coolDowns: VenueCoolDowns | null | undefined) {
  const call = async <T>(fn: (c: VenueCoolDowns) => Promise<T>): Promise<T> => {
    if (!coolDowns)
      throw new CoolDownError(
        'A cool-down after a loss reads your own venue account, and no venue is connected',
        'trade.cool_down_unavailable',
      );
    return fn(coolDowns);
  };
  return router({
    get: mountRecord(COOL_DOWN_GET, ({ ctx, input }) => call((c) => c.get(ctx.principal, input.owner)), guards),
    set: mountRecord(COOL_DOWN_SET, ({ ctx, input }) => call((c) => c.set(ctx.principal, input)), guards),
    hold: mountRecord(COOL_DOWN_HOLD, ({ ctx, input }) => call((c) => c.hold(ctx.principal, input)), guards),
    off: mountRecord(COOL_DOWN_OFF, ({ ctx, input }) => call((c) => c.off(ctx.principal, input.owner)), guards),
  });
}
