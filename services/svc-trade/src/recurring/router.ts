import { router, TRPCError } from '@intafaced/contracts/trpc';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import {
  RECURRING_CREATE,
  RECURRING_GET,
  RECURRING_LIST,
  RECURRING_PAUSE,
  RECURRING_RESUME,
  RECURRING_SUBMIT_PERMISSION,
  RECURRING_TERMINATE,
  RECURRING_UPDATE,
} from '@intafaced/contracts/trade-recurring-procedures';
import { TradeError } from '../spot/types.js';
import { trpcRefusalOf } from '../grid/bot-rest.js';
import { RecurringError, type RecurringBuys } from './recurring-buys.js';

const VERIFICATION_CODES = new Set(['trade.bots_verification_insufficient', 'trade.bots_verification_level_not_set']);
const CONFLICT_CODES = new Set([
  'trade.recurring_request_conflict',
  'trade.recurring_not_signing',
  'trade.recurring_ended',
  'trade.recurring_not_running',
  'trade.recurring_not_paused',
  'trade.recurring_buy_running',
]);

export function recurringTrpcError(error: unknown): unknown {
  if (error instanceof TRPCError) return error;
  if (error instanceof RecurringError) {
    const code =
      error.code === 'trade.recurring_not_found'
        ? 'NOT_FOUND'
        : CONFLICT_CODES.has(error.code)
          ? 'CONFLICT'
          : error.code === 'trade.recurring_unavailable'
            ? 'SERVICE_UNAVAILABLE'
            : 'BAD_REQUEST';
    return new TRPCError({ code, message: error.message, cause: error });
  }
  if (error instanceof TradeError && VERIFICATION_CODES.has(error.code)) {
    return new TRPCError({ code: 'FORBIDDEN', message: error.message, cause: error });
  }
  return error;
}

const refusalOf = trpcRefusalOf(recurringTrpcError);

export function recurringRouter(recurring: RecurringBuys | null | undefined) {
  const call = async <T>(fn: (r: RecurringBuys) => Promise<T>): Promise<T> => {
    if (!recurring)
      throw new RecurringError('Recurring buys trade on your own venue account, and no venue is connected', 'trade.recurring_unavailable');
    return fn(recurring);
  };
  return router({
    create: mountRecord(RECURRING_CREATE, ({ ctx, input }) => call((r) => r.create(ctx.principal, input, ctx.region)), refusalOf),
    submitPermission: mountRecord(
      RECURRING_SUBMIT_PERMISSION,
      ({ ctx, input }) => call((r) => r.submitPermission(ctx.principal, input)),
      refusalOf,
    ),
    get: mountRecord(
      RECURRING_GET,
      ({ ctx, input }) => call((r) => r.get(ctx.principal, input.ruleId, { prepare: input.prepare === true })),
      refusalOf,
    ),
    list: mountRecord(RECURRING_LIST, ({ ctx }) => call(async (r) => [...(await r.list(ctx.principal))]), refusalOf),
    update: mountRecord(RECURRING_UPDATE, ({ ctx, input }) => call((r) => r.update(ctx.principal, input)), refusalOf),
    pause: mountRecord(RECURRING_PAUSE, ({ ctx, input }) => call((r) => r.pause(ctx.principal, input.ruleId)), refusalOf),
    resume: mountRecord(RECURRING_RESUME, ({ ctx, input }) => call((r) => r.resume(ctx.principal, input.ruleId)), refusalOf),
    terminate: mountRecord(RECURRING_TERMINATE, ({ ctx, input }) => call((r) => r.terminate(ctx.principal, input.ruleId)), refusalOf),
  });
}
