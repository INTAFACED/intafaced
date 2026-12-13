import { StepUpCheckError } from '@intafaced/contracts/step-up-check';
import { router, TRPCError } from '@intafaced/contracts/trpc';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { GRID_SET_EXITS, GRID_SET_IDLE_YIELD, GRID_SUBMIT_PERMISSION } from '@intafaced/contracts/trade-grid-procedures';
import {
  gridAnswer,
  gridPresetsAnswer,
  gridSetupAnswer,
  gridTopUpAnswer,
  gridTopUpFreeAnswer,
  gridWithdrawalAnswer,
  ownGridAnswer,
} from '@intafaced/contracts/trade-call-schemas';
import {
  TRADE_BOTS_GRID_CREATE,
  TRADE_BOTS_GRID_GET,
  TRADE_BOTS_GRID_LIST,
  TRADE_BOTS_GRID_MODIFY,
  TRADE_BOTS_GRID_PRESETS,
  TRADE_BOTS_GRID_SETUP,
  TRADE_BOTS_GRID_STOP,
  TRADE_BOTS_GRID_TOP_UP,
  TRADE_BOTS_GRID_TOP_UP_FREE,
  TRADE_BOTS_GRID_WITHDRAW_PROFIT,
} from '@intafaced/contracts/trade-bots-procedures';
import { answerKeys } from '../answer-keys.js';
import { TradeError } from '../spot/types.js';
import { TradingControlError } from '../controls/trading-controls.js';
import { trpcRefusalOf } from './bot-rest.js';
import { GRID_CONFLICT_CODES, GRID_NOT_FOUND_CODES, GridError } from './errors.js';
import type { GridBotView, GridPresetsView, GridService, GridSetupView, GridTopUpView, GridWithdrawalView } from './grid-service.js';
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

answerKeys<GridSetupView>()(gridSetupAnswer);
answerKeys<GridPresetsView>()(gridPresetsAnswer);
answerKeys<GridBotView>()(ownGridAnswer);
answerKeys<VenueGridView | GridBotView>()(gridAnswer);
answerKeys<GridWithdrawalView>()(gridWithdrawalAnswer);
answerKeys<Awaited<ReturnType<GridService['topUpFree']>>>()(gridTopUpFreeAnswer);
answerKeys<GridTopUpView>()(gridTopUpAnswer);

export function gridRouter(grid?: GridService, venueGrid?: VenueGrid | null) {
  const call = async <T>(fn: (g: GridService) => Promise<T> | T): Promise<T> => {
    try {
      if (!grid) throw new GridError('The grid bot service is not mounted', 'trade.grid_unavailable');
      return await fn(grid);
    } catch (error) {
      throw gridTrpcError(error);
    }
  };
  return router({
    setup: mountRecord(TRADE_BOTS_GRID_SETUP, ({ ctx }) => call((g) => g.setup(ctx.principal)), gridRefusalOf),
    presets: mountRecord(TRADE_BOTS_GRID_PRESETS, () => call((g) => g.presets()), gridRefusalOf),
    create: mountRecord(
      TRADE_BOTS_GRID_CREATE,
      ({ ctx, input }) =>
        call((g): Promise<VenueGridView | GridBotView> =>
          venueGrid ? venueGrid.create(ctx.principal, input, ctx.region) : g.create(ctx.principal, input),
        ),
      gridRefusalOf,
    ),
    get: mountRecord(
      TRADE_BOTS_GRID_GET,
      ({ ctx, input }) =>
        call(async (g): Promise<VenueGridView | GridBotView> =>
          venueGrid && (await venueGrid.has(input.botId))
            ? venueGrid.get(ctx.principal, input.botId, { prepare: input.prepare === true })
            : g.get(ctx.principal, input.botId),
        ),
      gridRefusalOf,
    ),
    list: mountRecord(
      TRADE_BOTS_GRID_LIST,
      ({ ctx }) =>
        call(async (g): Promise<Array<VenueGridView | GridBotView>> => [
          ...(venueGrid ? await venueGrid.list(ctx.principal) : []),
          ...(await g.list(ctx.principal)),
        ]),
      gridRefusalOf,
    ),
    withdrawProfit: mountRecord(
      TRADE_BOTS_GRID_WITHDRAW_PROFIT,
      ({ ctx, input }) =>
        call(async (g): Promise<GridWithdrawalView> =>
          venueGrid && (await venueGrid.has(input.botId))
            ? venueGrid.withdrawProfit(ctx.principal, input.botId)
            : g.withdrawProfit(ctx.principal, input),
        ),
      gridRefusalOf,
    ),
    topUpFree: mountRecord(
      TRADE_BOTS_GRID_TOP_UP_FREE,
      ({ ctx, input }) => call((g) => g.topUpFree(ctx.principal, input.botId)),
      gridRefusalOf,
    ),
    topUp: mountRecord(TRADE_BOTS_GRID_TOP_UP, ({ ctx, input }) => call((g) => g.topUp(ctx.principal, input)), gridRefusalOf),
    modify: mountRecord(TRADE_BOTS_GRID_MODIFY, ({ ctx, input }) => call((g) => g.modify(ctx.principal, input)), gridRefusalOf),
    setExits: mountRecord(GRID_SET_EXITS, ({ ctx, input }) => call((g) => g.setExits(ctx.principal, input)), gridRefusalOf),
    setIdleYield: mountRecord(GRID_SET_IDLE_YIELD, ({ ctx, input }) => call((g) => g.setIdleYield(ctx.principal, input)), gridRefusalOf),
    stop: mountRecord(
      TRADE_BOTS_GRID_STOP,
      ({ ctx, input }) =>
        call(async (g): Promise<VenueGridView | GridBotView> =>
          venueGrid && (await venueGrid.has(input.botId)) ? venueGrid.stop(ctx.principal, input.botId) : g.stop(ctx.principal, input.botId),
        ),
      gridRefusalOf,
    ),
    submitPermission: mountRecord(
      GRID_SUBMIT_PERMISSION,
      ({ ctx, input }) =>
        call(async () => {
          if (!venueGrid) throw new GridError('The grid bot service is not mounted', 'trade.grid_unavailable');
          return venueGrid.submitPermission(ctx.principal, input);
        }),
      gridRefusalOf,
    ),
  });
}
