import { StepUpCheckError } from '@intafaced/contracts/step-up-check';
import { router, TRPCError } from '@intafaced/contracts/trpc';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { GRID_SUBMIT_PERMISSION } from '@intafaced/contracts/trade-grid-procedures';
import { gridAnswer } from '@intafaced/contracts/trade-call-schemas';
import {
  TRADE_BOTS_GRID_CREATE,
  TRADE_BOTS_GRID_GET,
  TRADE_BOTS_GRID_LIST,
  TRADE_BOTS_GRID_STOP,
  TRADE_BOTS_GRID_WITHDRAW_PROFIT,
} from '@intafaced/contracts/trade-bots-procedures';
import { answerKeys } from '../answer-keys.js';
import { TradeError } from '../spot/types.js';
import { TradingControlError } from '../controls/trading-controls.js';
import { trpcRefusalOf } from './bot-rest.js';
import { GRID_CONFLICT_CODES, GRID_NOT_FOUND_CODES, GridError } from './errors.js';
import type { VenueGrid, VenueGridView } from './venue-grid.js';

const VERIFICATION_CODES = new Set(['trade.bots_verification_insufficient', 'trade.bots_verification_level_not_set']);

export function gridTrpcError(error: unknown): unknown {
  if (error instanceof TRPCError) return error;
  if (error instanceof GridError) {
    const code = GRID_NOT_FOUND_CODES.has(error.code)
      ? 'NOT_FOUND'
      : GRID_CONFLICT_CODES.has(error.code)
        ? 'CONFLICT'
        : error.code === 'trade.grid_unavailable'
          ? 'SERVICE_UNAVAILABLE'
          : error.code === 'trade.api_withdraw_not_allowed' || error.code === 'trade.bots_grid_withdraw_not_permitted'
            ? 'FORBIDDEN'
            : 'BAD_REQUEST';
    return new TRPCError({ code, message: error.message, cause: error });
  }
  if (error instanceof StepUpCheckError) {
    return new TRPCError({
      code: error.code === 'identity.step_up_required' ? 'FORBIDDEN' : 'SERVICE_UNAVAILABLE',
      message: error.message,
      cause: error,
    });
  }
  if (error instanceof TradeError) {
    return new TRPCError({ code: VERIFICATION_CODES.has(error.code) ? 'FORBIDDEN' : 'BAD_REQUEST', message: error.message, cause: error });
  }
  if (error instanceof TradingControlError) return new TRPCError({ code: 'FORBIDDEN', message: error.message, cause: error });
  return error;
}

const gridRefusalOf = trpcRefusalOf(gridTrpcError);

answerKeys<VenueGridView>()(gridAnswer);

export function gridRouter(venueGrid?: VenueGrid | null) {
  const call = async <T>(fn: (g: VenueGrid) => Promise<T> | T): Promise<T> => {
    try {
      if (!venueGrid) throw new GridError('The grid bot service is not mounted', 'trade.grid_unavailable');
      return await fn(venueGrid);
    } catch (error) {
      throw gridTrpcError(error);
    }
  };
  return router({
    create: mountRecord(TRADE_BOTS_GRID_CREATE, ({ ctx, input }) => call((g) => g.create(ctx.principal, input, ctx.region)), gridRefusalOf),
    get: mountRecord(
      TRADE_BOTS_GRID_GET,
      ({ ctx, input }) => call((g) => g.get(ctx.principal, input.botId, { prepare: input.prepare === true })),
      gridRefusalOf,
    ),
    list: mountRecord(TRADE_BOTS_GRID_LIST, ({ ctx }) => call((g) => g.list(ctx.principal)), gridRefusalOf),
    withdrawProfit: mountRecord(
      TRADE_BOTS_GRID_WITHDRAW_PROFIT,
      ({ ctx, input }) => call((g) => g.withdrawProfit(ctx.principal, input.botId)),
      gridRefusalOf,
    ),
    stop: mountRecord(TRADE_BOTS_GRID_STOP, ({ ctx, input }) => call((g) => g.stop(ctx.principal, input.botId)), gridRefusalOf),
    submitPermission: mountRecord(
      GRID_SUBMIT_PERMISSION,
      ({ ctx, input }) => call((g) => g.submitPermission(ctx.principal, input)),
      gridRefusalOf,
    ),
  });
}
