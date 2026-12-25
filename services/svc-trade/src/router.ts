import { TRADE_COIN_FACTS } from '@intafaced/contracts/trade-coin-facts-procedures';
import { TRADE_HEADLINES } from '@intafaced/contracts/trade-headlines-procedures';
import { TRADE_DAY_LINES } from '@intafaced/contracts/trade-day-lines-procedures';
import { TRADE_MARKET_DAYS } from '@intafaced/contracts/trade-market-days-procedures';
import { TRADE_OPTIONS_DAY_VOLUME } from '@intafaced/contracts/trade-options-volume-procedures';
import { unsetOptionsVolume, type OptionsVolumeReader } from './spot/options-outside-quotes.js';
import { unsetHeadlines, type HeadlinesReader } from './market-facts/headlines.js';
import { unsetCoinFacts, type CoinFactsReader } from './market-facts/coin-facts.js';
import { asFactsTrpc } from './market-facts/outside-json.js';
import type { RecurringBuys } from './recurring/recurring-buys.js';
import { recurringRouter } from './recurring/router.js';
import type { VenueAutoTopUp } from './venue/auto-top-up.js';
import { NO_DAY_LINES, type DayLinesReader } from './venue/venue-day-lines.js';
import { autoTopUpRouter } from './venue/auto-top-up-router.js';
import type { VenueRiskAlerts } from './venue/risk-alerts.js';
import { riskAlertsRouter } from './venue/risk-alerts-router.js';
import type { MarginUseWatch } from './venue/margin-use-watch.js';
import { marginUseWorkItemsRouter } from './venue/margin-use-router.js';
import type { VenueProfitLocks } from './venue/profit-lock.js';
import { profitLockRouter } from './venue/profit-lock-router.js';
import { tradeJournalRouter } from './venue/trade-journal-router.js';
import type { TradeJournalDeps } from './venue/trade-journal.js';
import type { VenueDailyLossLimits } from './venue/daily-loss-limit.js';
import { dailyLossRouter } from './venue/daily-loss-router.js';
import { ownAgentsRouter, type OwnAgentsDoor } from './venue/own-agents-router.js';
import type { VenueCoolDowns } from './venue/cool-down.js';
import { coolDownRouter } from './venue/cool-down-router.js';
import { accountCopyRouter, accountLookRouter, type AccountCopyDoor, type CopyClosed } from './venue/account-copy.js';
import { replayRouter } from './venue/replay.js';
import type { VenueTradeLimits } from './venue/trade-limit.js';
import { tradeLimitRouter } from './venue/trade-limit-router.js';
import { venueOrderLabelsRouter } from './venue/order-labels-router.js';
import { venueOwnActionsRouter } from './venue/own-actions-router.js';
import { sharedTradesRouter, type SharedTrades } from './venue/shared-trades.js';
import { keptMonthsRouter, type KeptMonthsStore } from './statements/kept-months.js';
import { venueConvertRouter } from './venue/venue-convert-router.js';
import type { VenueConverts } from './venue/venue-convert.js';
import { entryExitsRouter } from './venue/entry-exits-router.js';
import { venueActionRouter, type ActionDoors } from './venue/venue-action-router.js';
import type { VenueEntryExits } from './venue/entry-exits.js';
import type { UserVenueDoor } from './venue/user-venue-door.js';
import { builderFeeAdminRouter, type BuilderFeeReconReader } from './builder-fee/builder-fee-admin.js';
import { agentDeskAdminRouter } from './venue/agent-desk-admin.js';
import { venueAccountAdminRouter } from './admin/venue-account-admin.js';
import type { VenueAccountReadDeps } from './admin/venue-account-read.js';
import { quantLiveAdminRouter } from './quant/live-run/halts-admin.js';
import type { StrategyHaltDesk } from './quant/live-run/halts.js';
import type { AgentDesk } from './venue/agent-desk.js';
import { z } from 'zod';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { venueReviewRouter, type VenueDoors } from './venue/venue-review-router.js';
import { pastPricesProcedure, type PastPriceDoors } from './venue/past-prices.js';
import { ownBookDoors } from './own-book-doors.js';
import { tradeRefusal } from './record-refusal.js';
import { StepUpCheckError } from '@intafaced/contracts/step-up-check';
import { JurisdictionError, mergeRouters, router, publicProcedure, scopedProcedure, TRPCError } from '@intafaced/contracts/trpc';
import { AuthError } from '@intafaced/auth';
import { formatAmount, LedgerError } from '@intafaced/ledger-client';
import { publicLedgerCode, publicLedgerMessage, SETTLEMENT_PENDING } from './ledger-public-code.js';
import { TradeError, type Market } from './spot/types.js';
import {
  FillsMineLimitUnsetError,
  MarketsLimitUnsetError,
  OpenOrdersLimitUnsetError,
  OrderHistoryLimitUnsetError,
  type TradeService,
} from './spot/trade-service.js';
import './desk/answers.js';
import { signalsRouter } from './signals/router.js';
import type { SignalDesk } from './signals/signal-desk.js';
import type { PlatformPauseDesk } from './controls/platform-pauses.js';
import { TradeOpsError } from './admin/common.js';
import { isPremarket } from './futures/premarket.js';
import { describeOptionsPolicy } from './spot/options-policy.js';
import { deskTrpcError } from './desk/errors.js';
import { optionsDeskProcedures } from './desk/procedures.js';
import { tradingControlsRouter } from './controls/router.js';
import { TradingControlError, type TradingControls } from './controls/trading-controls.js';
import { tradeOpsAdminRouter } from './admin/router.js';
import { ownVenueActivityRouter, type OwnVenueActivityDeps } from './venue/own-activity-router.js';
import type { TradeOpsAdmin } from './admin/service.js';
import { decimal } from '@intafaced/contracts/trade-call-schemas';
import { TRADE_OPTIONS_POLICY } from '@intafaced/contracts/trade-options-procedures';
import { TRADE_STAFF_ACCESS_MINE } from '@intafaced/contracts/trade-staff-access-procedures';

const marketOutput = z.object({
  id: z.string().guid(),
  symbol: z.string(),
  base: z.string(),
  quote: z.string(),
  kind: z.enum(['spot', 'futures', 'options']),
  status: z.enum(['pending', 'active', 'halted', 'delisted']),
  tickSize: decimal,
  lotSize: decimal,
  minQty: decimal,
  maxQty: decimal.nullable(),
  minNotional: decimal,
  makerBps: z.number().int(),
  takerBps: z.number().int(),
  listedAt: z.string().nullable(),
  futuresContractStyle: z.enum(['perpetual', 'dated']).nullable(),
  futuresExpiryAt: z.string().nullable(),
  family: z.enum(['linear', 'inverse']).nullable(),
  settleAsset: z.string().nullable(),
  contractSize: decimal.nullable(),
  premarket: z.boolean(),
});

function presentMarket(market: Market) {
  const futuresStyle: 'perpetual' | 'dated' | null =
    market.kind === 'futures' ? (market.futuresContractStyle === 'dated' ? 'dated' : 'perpetual') : null;
  return {
    id: market.id,
    symbol: market.symbol,
    base: market.baseAsset,
    quote: market.quoteAsset,
    kind: market.kind,
    status: market.status,
    tickSize: formatAmount(market.tickSize),
    lotSize: formatAmount(market.lotSize),
    minQty: formatAmount(market.minQty),
    maxQty: market.maxQty === null ? null : formatAmount(market.maxQty),
    minNotional: formatAmount(market.minNotional),
    makerBps: market.makerBps,
    takerBps: market.takerBps,
    listedAt: market.listedAt?.toISOString() ?? null,
    futuresContractStyle: futuresStyle,
    futuresExpiryAt: market.futuresExpiryAt?.toISOString() ?? null,
    family: market.kind === 'futures' ? (market.futuresFamily ?? null) : null,
    settleAsset: market.kind === 'futures' ? (market.futuresSettleAsset ?? null) : null,
    contractSize: market.kind === 'futures' && market.contractSize != null ? formatAmount(market.contractSize) : null,
    premarket: isPremarket(market),
  };
}

function toTrpcError(err: unknown): TRPCError {
  const desk = deskTrpcError(err);
  if (desk) return desk;
  if (err instanceof StepUpCheckError) {
    const code = err.code === 'identity.step_up_required' ? 'FORBIDDEN' : 'SERVICE_UNAVAILABLE';
    return new TRPCError({ code, message: err.message, cause: err });
  }
  if (err instanceof TradingControlError) {
    let code: 'SERVICE_UNAVAILABLE' | 'CONFLICT' | 'FORBIDDEN' = 'FORBIDDEN';
    if (err.code === 'authority.unavailable') code = 'SERVICE_UNAVAILABLE';
    else if (err.code === 'operation.conflict') code = 'CONFLICT';
    return new TRPCError({
      code,
      message: err.message,
      cause: err,
    });
  }
  if (
    err instanceof FillsMineLimitUnsetError ||
    err instanceof OrderHistoryLimitUnsetError ||
    err instanceof OpenOrdersLimitUnsetError ||
    err instanceof MarketsLimitUnsetError
  ) {
    return new TRPCError({ code: 'BAD_REQUEST', message: `${err.message} [${err.code}]`, cause: err });
  }

  if (err instanceof TradeError) {
    switch (err.code) {
      case 'trade.market_not_found':
      case 'trade.order_not_found':
        return new TRPCError({ code: 'NOT_FOUND', message: err.message, cause: err });
      case 'trade.not_owner':
        return new TRPCError({ code: 'FORBIDDEN', message: err.message, cause: err });
      case 'trade.spot_disabled':
      case 'trade.market_not_tradable':
      case 'trade.market_kind_unsupported':
      case 'trade.futures_disabled':
      case 'trade.fx_not_spot':
      case 'trade.paper_fill_refused':
      case 'trade.email_proof_required':
      case 'trade.bots_verification_insufficient':
      case 'trade.bots_verification_level_not_set':
        return new TRPCError({ code: 'FORBIDDEN', message: err.message, cause: err });
      case 'trade.identity_unavailable':
        return new TRPCError({ code: 'SERVICE_UNAVAILABLE', message: err.message, cause: err });
      case 'trade.perks_unavailable':
        return new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: err.message, cause: err });
      case 'trade.dust_fill':
      case 'trade.fee_exceeds_fill':
      case 'trade.hold_uncovered':
      case 'trade.reconcile_unknown_engine_miss':
        return new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: err.message, cause: err });
      default:
        return new TRPCError({ code: 'BAD_REQUEST', message: err.message, cause: err });
    }
  }

  if (err instanceof JurisdictionError) {
    return new TRPCError({ code: 'FORBIDDEN', message: err.message, cause: err });
  }

  if (err instanceof AuthError) {
    return new TRPCError({ code: err.code === 'mfa.required' ? 'UNAUTHORIZED' : 'FORBIDDEN', message: err.message, cause: err });
  }

  if (err instanceof LedgerError) {
    const published = publicLedgerCode(err);
    if (published === err.code) return new TRPCError({ code: 'BAD_REQUEST', message: err.message, cause: err });
    const message = publicLedgerMessage(err);
    const cause = new LedgerError(message, published);
    cause.cause = err;
    if (err.stack) cause.stack = err.stack;
    return new TRPCError({ code: published === SETTLEMENT_PENDING ? 'SERVICE_UNAVAILABLE' : 'BAD_REQUEST', message, cause });
  }

  return new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Request failed', cause: err });
}

export interface DeskFacts {
  readonly coins: CoinFactsReader;
  readonly headlines: HeadlinesReader;
  readonly optionsVolume: OptionsVolumeReader;
  readonly dayLines: DayLinesReader;
}

const inlineSchema1 = z.object({ kind: z.enum(['bot_type', 'symbol']), value: z.string().trim().min(1).max(80) }).strict();
const inlineSchema2 = z.object({ ok: z.boolean(), service: z.literal('svc-trade') });
const inlineSchema3 = z.object({ limit: z.number().int().min(1).max(500) });
const inlineSchema4 = z.array(marketOutput);
const inlineSchema30 = z.object({ requestId: z.string().uuid() }).strict();
const inlineSchema31 = z.object({ requestId: z.string().uuid(), operationId: z.string().trim().min(1).max(128) }).strict();
export function createTradeRouter(
  trade: TradeService,
  controls?: TradingControls,
  admin?: TradeOpsAdmin,
  platformPauses?: PlatformPauseDesk,
  builderFees?: BuilderFeeReconReader,
  venueActivity?: OwnVenueActivityDeps,
  signals?: SignalDesk,
  agentDesk?: AgentDesk | null,
  quantHalts?: StrategyHaltDesk | null,
  recurring?: RecurringBuys | null,
  autoTopUp?: VenueAutoTopUp | null,
  venueAccounts?: VenueAccountReadDeps | null,
  riskAlerts?: VenueRiskAlerts | null,
  journal?: TradeJournalDeps | null,
  dailyLoss?: VenueDailyLossLimits | null,
  venueDoor?: (Pick<UserVenueDoor, 'orderLabelsOf' | 'ownActionsOf' | 'withdrawUnsent' | 'orderByKey'> & AccountCopyDoor) | null,
  profitLocks?: VenueProfitLocks | null,
  marginUse?: MarginUseWatch | null,
  entryExits?: VenueEntryExits | null,
  facts?: DeskFacts | null,
  coolDowns?: VenueCoolDowns | null,
  tradeLimits?: VenueTradeLimits | null,
  ownAgents?: OwnAgentsDoor | null,
  venueConverts?: VenueConverts | null,
  venues?: (VenueDoors & ActionDoors & PastPriceDoors) | null,
  sharedTrades?: SharedTrades | null,
  copyClosed?: ((copy: CopyClosed) => Promise<void>) | null,
  keptMonths?: KeptMonthsStore | null,
) {
  const pauses = async <T>(fn: (desk: PlatformPauseDesk) => Promise<T>): Promise<T> => {
    try {
      if (!platformPauses) throw new TradeOpsError('copy_bots_pauses_unavailable', 'The bots kill switch is not available');
      return await fn(platformPauses);
    } catch (err) {
      if (err instanceof TradeOpsError) {
        const code = err.code.endsWith('_not_found')
          ? 'NOT_FOUND'
          : err.code === 'copy_bots_pauses_unavailable'
            ? 'SERVICE_UNAVAILABLE'
            : err.code.startsWith('approval_') || err.code.startsWith('copy_bots_scope_') || err.code.startsWith('copy_bots_request_')
              ? 'CONFLICT'
              : 'BAD_REQUEST';
        throw new TRPCError({ code, message: `${err.message} [trade_ops.${err.code}]`, cause: err });
      }
      throw toTrpcError(err);
    }
  };
  const pauseScope = inlineSchema1;
  return router({
    accountControls: tradingControlsRouter(controls),
    admin: mergeRouters(
      tradeOpsAdminRouter(admin),
      builderFeeAdminRouter(builderFees),
      agentDeskAdminRouter(agentDesk),
      venueAccountAdminRouter(venueAccounts),
      quantLiveAdminRouter(quantHalts),
    ),
    staffAccess: router({
      mine: mountRecord(
        TRADE_STAFF_ACCESS_MINE,
        async ({ ctx, input }) => {
          if (!admin) throw new TRPCError({ code: 'SERVICE_UNAVAILABLE', message: 'trade_ops_admin_unconfigured' });
          try {
            return await admin.staffAccessOf(ctx.principal, input);
          } catch (err) {
            if (err instanceof TradeOpsError)
              throw new TRPCError({ code: 'BAD_REQUEST', message: `${err.message} [trade_ops.${err.code}]`, cause: err });
            throw toTrpcError(err);
          }
        },
        tradeRefusal,
      ),
    }),
    venue: ownVenueActivityRouter(venueActivity),
    signals: signalsRouter(signals),
    bots: router({ recurring: recurringRouter(recurring) }),
    autoTopUp: autoTopUpRouter(autoTopUp),
    riskAlerts: riskAlertsRouter(riskAlerts),
    profitLock: profitLockRouter(profitLocks),
    ...(marginUse ? { workItems: marginUseWorkItemsRouter(marginUse) } : {}),
    journal: tradeJournalRouter(journal),
    dailyLoss: dailyLossRouter(dailyLoss),
    coolDown: coolDownRouter(coolDowns),
    accountCopy: accountCopyRouter(venueDoor, copyClosed),
    accountLook: accountLookRouter(venueDoor),
    replay: replayRouter(venueDoor),
    tradeLimit: tradeLimitRouter(tradeLimits),
    ownAgents: ownAgentsRouter(ownAgents),
    venueOrderLabels: venueOrderLabelsRouter(venueDoor),
    venueOwnActions: venueOwnActionsRouter(venueDoor),
    venueConvert: venueConvertRouter(venueDoor, venueConverts),
    venueReview: venueReviewRouter(venues),
    venueAction: venueActionRouter(venues),
    entryExits: entryExitsRouter(entryExits),
    sharedTrades: sharedTradesRouter(sharedTrades),
    keptMonths: keptMonthsRouter(keptMonths),
    health: publicProcedure.output(inlineSchema2).query(() => ({ ok: true, service: 'svc-trade' as const })),

    markets: router({
      list: publicProcedure
        .input(inlineSchema3)
        .output(inlineSchema4)
        .query(async ({ input }) => (await trade.markets(input.limit)).map(presentMarket)),
    }),

    facts: router({
      coin: mountRecord(
        TRADE_COIN_FACTS,
        ({ input }) => asFactsTrpc(() => (facts?.coins ?? unsetCoinFacts).coin(input.asset)),
        tradeRefusal,
      ),
      headlines: mountRecord(
        TRADE_HEADLINES,
        ({ input }) => asFactsTrpc(() => (facts?.headlines ?? unsetHeadlines).headlines(input)),
        tradeRefusal,
      ),
      optionsVolume: mountRecord(
        TRADE_OPTIONS_DAY_VOLUME,
        ({ input }) => asFactsTrpc(() => (facts?.optionsVolume ?? unsetOptionsVolume).dayVolume(input.asset)),
        tradeRefusal,
      ),
      dayLines: mountRecord(
        TRADE_DAY_LINES,
        ({ input }) => (facts?.dayLines ?? NO_DAY_LINES).answer(input?.every, input?.compact ? { compact: true } : undefined),
        tradeRefusal,
      ),
      marketDays: mountRecord(
        TRADE_MARKET_DAYS,
        ({ input }) => (facts?.dayLines ?? NO_DAY_LINES).days(input?.compact ? { compact: true } : undefined),
        tradeRefusal,
      ),
      pastPrices: pastPricesProcedure(venues),
    }),

    ...ownBookDoors,

    options: router({
      policy: mountRecord(TRADE_OPTIONS_POLICY, () => describeOptionsPolicy(), tradeRefusal),
      ...optionsDeskProcedures(trade),
    }),

    copy: router({
      ops: router({
        pauses: router({
          desk: scopedProcedure('admin:read', { module: 'trade' }).query(({ ctx }) => pauses((desk) => desk.desk(ctx.principal))),
          request: scopedProcedure('admin:read', { module: 'trade' })
            .input(inlineSchema30)
            .query(({ ctx, input }) => pauses((desk) => desk.request(ctx.principal, input.requestId))),
          propose: scopedProcedure('admin:write', { module: 'trade' })
            .input(
              z
                .object({
                  requestId: z.string().uuid(),
                  op: z.enum(['pause', 'resume']),
                  scope: pauseScope,
                  approvalId: z.string().trim().min(1).max(128),
                })
                .strict(),
            )
            .mutation(({ ctx, input }) => pauses((desk) => desk.propose(ctx.principal, input))),
          confirm: scopedProcedure('admin:write', { module: 'trade' })
            .input(inlineSchema31)
            .mutation(({ ctx, input }) => pauses((desk) => desk.confirm(ctx.principal, input))),
        }),
      }),
    }),
  });
}

export type TradeRouter = ReturnType<typeof createTradeRouter>;
