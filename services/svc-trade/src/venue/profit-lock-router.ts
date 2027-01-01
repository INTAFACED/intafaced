import { router, TRPCError } from '@intafaced/contracts/trpc';
import { mountRecord, type RefusalOf } from '@intafaced/contracts/procedure-mount';
import { PROFIT_LOCK_DECLINE, PROFIT_LOCK_GET, PROFIT_LOCK_SET } from '@intafaced/contracts/trade-profit-lock-procedures';
import { VenueRefusalError } from '@intafaced/venue-contracts';
import { ProfitLockError, type VenueProfitLocks } from './profit-lock.js';
import { UserVenueDoorError } from './user-venue-door.js';
import { isVenueAwayError } from './venue-capabilities.js';
import { venueChecks } from './venue-trade-clear.js';

const STATUS: Record<ProfitLockError['code'], TRPCError['code']> = {
  'trade.profit_lock_unavailable': 'SERVICE_UNAVAILABLE',
  'trade.profit_lock_request_invalid': 'BAD_REQUEST',
  'trade.profit_lock_field_invalid': 'BAD_REQUEST',
  'trade.profit_lock_address_ours': 'BAD_REQUEST',
  'trade.profit_lock_address_mistyped': 'BAD_REQUEST',
  'trade.profit_lock_no_offer': 'CONFLICT',
};

function asProfitLockError(err: unknown): ProfitLockError | undefined {
  if (err instanceof ProfitLockError) return err;
  if (err instanceof UserVenueDoorError && err.status < 500) return new ProfitLockError(err.message, 'trade.profit_lock_request_invalid');
  if (err instanceof VenueRefusalError)
    return new ProfitLockError(
      err.refusal.detail,
      isVenueAwayError(err) ? 'trade.profit_lock_unavailable' : 'trade.profit_lock_request_invalid',
    );
  return undefined;
}

const refusalOf: RefusalOf = (err) => {
  const e = asProfitLockError(err);
  return e ? { code: e.code, error: new TRPCError({ code: STATUS[e.code], message: e.message, cause: e }) } : undefined;
};

const guards = { refusalOf, checks: venueChecks };

export function profitLockRouter(locks: VenueProfitLocks | null | undefined) {
  const call = async <T>(fn: (l: VenueProfitLocks) => Promise<T>): Promise<T> => {
    if (!locks)
      throw new ProfitLockError('Profit lock watches your own venue account, and no venue is connected', 'trade.profit_lock_unavailable');
    return fn(locks);
  };
  return router({
    get: mountRecord(PROFIT_LOCK_GET, ({ ctx, input }) => call((l) => l.get(ctx.principal, input.owner)), guards),
    set: mountRecord(PROFIT_LOCK_SET, ({ ctx, input }) => call((l) => l.set(ctx.principal, input)), guards),
    decline: mountRecord(
      PROFIT_LOCK_DECLINE,
      ({ ctx, input }) => call((l) => l.decline(ctx.principal, input.owner, input.offerKey)),
      guards,
    ),
  });
}
