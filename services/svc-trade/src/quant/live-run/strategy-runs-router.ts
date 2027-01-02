import { forwardedPrincipalHeaders } from '@intafaced/contracts/edge';
import { mountRecord, type RefusalOf } from '@intafaced/contracts/procedure-mount';
import { router, TRPCError } from '@intafaced/contracts/trpc';
import {
  STRATEGY_RUNS_BRING_BACK,
  STRATEGY_RUNS_END_ALERT_KEY,
  STRATEGY_RUNS_GET,
  STRATEGY_RUNS_LIMITS,
  STRATEGY_RUNS_LIST,
  STRATEGY_RUNS_NEW_ALERT_KEY,
  STRATEGY_RUNS_NOW,
  STRATEGY_RUNS_RENEW,
  STRATEGY_RUNS_RESULT,
  STRATEGY_RUNS_START,
  STRATEGY_RUNS_STOP,
  STRATEGY_RUNS_STOP_ALL,
} from '@intafaced/contracts/trade-strategy-runs-procedures';
import { VenueRefusalError } from '@intafaced/venue-contracts';
import { UserVenueDoorError } from '../../venue/user-venue-door.js';
import { venueChecks } from '../../venue/venue-trade-clear.js';
import { LiveRunError } from './live-runs.js';
import type { StrategyDoor } from './strategy-door.js';
import { Unreadable } from './whole-day.js';

/** What the record names. Everything else is told in words under one of the two names at its end. */
const NAMED: Readonly<Record<string, TRPCError['code']>> = STRATEGY_RUNS_START.refusals;

const refusalOf: RefusalOf = (err) => {
  const as = (code: string, message: string) => ({
    code,
    error: new TRPCError({ code: NAMED[code] ?? 'BAD_REQUEST', message, cause: err }),
  });
  if (err instanceof LiveRunError)
    return as(NAMED[err.code] ? err.code : err.status >= 500 ? 'quant.strategy_unavailable' : 'quant.strategy_refused', err.message);
  if (err instanceof VenueRefusalError)
    return as(err.refusal.code === 'venue_down' ? 'quant.strategy_unavailable' : 'quant.strategy_refused', err.refusal.detail);
  // Pressed twice: the first one is still on its way, and the same call made again says what became of it.
  if (err instanceof UserVenueDoorError)
    return as(
      err.status >= 500 || err.code === 'idempotency.in_progress' ? 'quant.strategy_unavailable' : 'quant.strategy_refused',
      err.message,
    );
  if (err instanceof Unreadable) return as('quant.strategy_unavailable', err.message);
  return undefined;
};

export function strategyRunsRouter(door: StrategyDoor | null | undefined) {
  const on = (): StrategyDoor => {
    if (!door) throw new LiveRunError('quant.signal_runs_off', 'no exchange is connected here', 409);
    return door;
  };
  const guards = { refusalOf, checks: venueChecks };
  return router({
    start: mountRecord(
      STRATEGY_RUNS_START,
      ({ ctx, input }) => on().start(ctx.principal, input, { region: ctx.region, forwarded: forwardedPrincipalHeaders(ctx) }),
      guards,
    ),
    list: mountRecord(STRATEGY_RUNS_LIST, ({ ctx }) => on().list(ctx.principal), guards),
    get: mountRecord(STRATEGY_RUNS_GET, ({ ctx, input }) => on().get(ctx.principal, input.runId), guards),
    result: mountRecord(STRATEGY_RUNS_RESULT, ({ ctx, input }) => on().result(ctx.principal, input.runId), guards),
    stop: mountRecord(STRATEGY_RUNS_STOP, ({ ctx, input }) => on().stop(ctx.principal, input.runId, input.positions), guards),
    limits: mountRecord(STRATEGY_RUNS_LIMITS, ({ ctx, input }) => on().limits(ctx.principal, input.runId, input.limits), guards),
    newAlertKey: mountRecord(STRATEGY_RUNS_NEW_ALERT_KEY, ({ ctx, input }) => on().newAlertKey(ctx.principal, input.runId), guards),
    endAlertKey: mountRecord(STRATEGY_RUNS_END_ALERT_KEY, ({ ctx, input }) => on().endAlertKey(ctx.principal, input.runId), guards),
    now: mountRecord(STRATEGY_RUNS_NOW, ({ ctx }) => on().now(ctx.principal, forwardedPrincipalHeaders(ctx)), guards),
    stopEverything: mountRecord(
      STRATEGY_RUNS_STOP_ALL,
      ({ ctx, input }) => on().stopEverything(ctx.principal, input.positions, forwardedPrincipalHeaders(ctx)),
      guards,
    ),
    renew: mountRecord(STRATEGY_RUNS_RENEW, ({ ctx, input }) => on().renew(ctx.principal, input), guards),
    bringBack: mountRecord(STRATEGY_RUNS_BRING_BACK, ({ ctx, input }) => on().bringBack(ctx.principal, input), guards),
  });
}
