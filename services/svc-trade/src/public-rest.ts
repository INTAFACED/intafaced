import { spotOrderTypes, venueSpotOrderTypes, type VenueSpotMarketOrderCapabilities } from '@intafaced/contracts/spot-order-types';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { TradingSchedule, UpcomingMaintenance } from '@intafaced/contracts';
import { isScheduleKey, isScheduleOpen, nextScheduleTransition, TRADING_SCHEDULES } from '@intafaced/contracts/instruments';
import { upcomingMaintenanceFor } from '@intafaced/contracts/market-maintenance';
import { TIMEFRAMES, timeframeSchema, RATE_LIMITS, type Timeframe } from '@intafaced/exchange-contract';
import type { MarketStateSnapshot } from '@intafaced/exchange-contract';
import { formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client';
import { presentAlgoCapabilityNote } from './algo/algo-capability.js';
import { presentFuturesJobsCapabilityNote } from './futures/futures-jobs-capability.js';
import { readTradePlanes } from './futures/plane-capabilities.js';
import { checkMarginModeForFuturesOpen, NAMED_MARGIN_MODES } from './futures/margin-mode.js';
import { isPremarket } from './futures/premarket.js';
import { visibleOnPublicBoard } from './futures/futures-reads.js';
import { badRequest, badSymbol, logMappedUpstreamError, notSupported, toCcxtError, type CcxtErrorResponse } from './ccxt-errors.js';
import type { EngineDepth } from './spot/matching-client.js';
import { MatchingNoBookError, MatchingUnavailableError } from './spot/matching-client.js';
import { fxNamedDegrade, isFxProduct } from './spot/fx-product.js';
import { percentageOf, type TickerStats24h } from './spot/ticker-stats.js';
import type { Candle, Market, PublicTapePrint } from './spot/types.js';
import { publicMarketLifecycle } from './public-market-lifecycle.js';
import type { MarketMaintenanceBoard } from './market-maintenance-read.js';
import { PAIR_RULE_NOT_SET, type PairHalt, type PairRisk, type PairRules } from './spot/pair-rules.js';
import { logRefusalSpec } from './refusal-spec-log.js';
import type { ChartOwnerValuesPublicReader } from './admin/chart-owner-values.js';
import type { CandleGate } from './admin/chart-feed-controls.js';
import { publicRead } from './route-inventory.js';
import { registerMarketAnalyticsRoute } from './spot/market-analytics.js';
import type { HistoryDatasetsPort } from './spot/history-datasets.js';
import { registerHistoryRestRoutes } from './spot/history-rest.js';

const MAX_DEPTH = 500;
const MAX_TRADES = 500;
const MAX_CANDLES = 1000;
const MAX_MARKETS = 500;

export const TRADE_ORDERBOOK_LIMIT_UNSET = 'trade.orderbook_limit_unset' as const;
export const TRADE_TRADES_LIMIT_UNSET = 'trade.trades_limit_unset' as const;
export const TRADE_OHLCV_LIMIT_UNSET = 'trade.ohlcv_limit_unset' as const;
export const TRADE_MARKETS_LIMIT_UNSET = 'trade.markets_limit_unset' as const;
export const TRADE_TICKERS_LIMIT_UNSET = 'trade.tickers_limit_unset' as const;
const TRADE_OHLCV_TIMEFRAME_UNSET = 'trade.ohlcv_timeframe_unset' as const;
export interface PublicRestDeps {
  markets(limit: number): Promise<Market[]>;
  marketBySymbol(symbol: string): Promise<Market | null>;
  publishedFeeRates?(markets: readonly Market[]): Promise<ReadonlyMap<string, { makerBps: number; takerBps: number }> | null>;
  chartOwnerValues?: ChartOwnerValuesPublicReader;
  chartFeedGate?: (symbol: string) => Promise<CandleGate>;
  rulebook?(which: 'current' | 'versions'): Promise<unknown>;
  lifecycleForMarket?(market: Market): MarketStateSnapshot | null | Promise<MarketStateSnapshot | null>;
  maintenanceBoard?: MarketMaintenanceBoard;
  bookHalt?(
    market: Market,
  ): Promise<{ halted: boolean; venueHalted: boolean; haltedSince?: string | null; venueHaltedSince?: string | null }>;
  pairRulesForMarket?(market: Market): Promise<PairRules>;
  pairRulesForMarkets?(markets: readonly Market[]): Promise<ReadonlyMap<string, PairRules>>;
  pairRiskForMarkets?(markets: readonly Market[]): Promise<ReadonlyMap<string, PairRisk>>;
  onPairRulesReadError?(err: unknown): void;
  venueSpotMarkets?: () => Promise<readonly VenueSpotMarketOrderCapabilities[]>;
  depth(marketId: string, limit: number): Promise<EngineDepth>;
  publicTape(marketId: string, limit: number, sinceMs?: number): Promise<PublicTapePrint[]>;
  candles(marketId: string, timeframe: Timeframe, limit: number, sinceMs?: number): Promise<Candle[]>;
  tickerStats?(
    marketIds: readonly string[],
    nowMs: number,
    newestPrintMs?: ReadonlyMap<string, number>,
  ): Promise<Map<string, TickerStats24h>>;
  now?: () => number;
  history?: HistoryDatasetsPort;
  fundingRateForMarket?: (
    marketId: string,
    symbol: string,
  ) =>
    | Promise<{
        fundingRate: string;
        fundingTimestamp: number;
        fundingDatetime: string;
        nextFundingTimestamp: number | null;
        markPrice: string | null;
        indexPrice: string | null;
      } | null>
    | {
        fundingRate: string;
        fundingTimestamp: number;
        fundingDatetime: string;
        nextFundingTimestamp: number | null;
        markPrice: string | null;
        indexPrice: string | null;
      }
    | null;
  algo?: { readonly createEnabled: boolean; readonly jobsEnabled: boolean };
  futures?: {
    readonly jobsEnabled: boolean;
    readonly orderableEnabled?: boolean;
    readonly profitSourceConfigured?: boolean;
    readonly fundingMaxAbsRateConfigured?: boolean;
    readonly fundingMarketCount?: number;
    readonly venueMarkConfigured?: boolean;
    readonly fundingIntervalConfigured?: boolean;
    readonly maxLeverage?: string | null;
  };
  futuresTestSeed?: boolean;
  futuresMatchingEnabled?: boolean;
}

function sendCcxt(reply: FastifyReply, res: CcxtErrorResponse): FastifyReply {
  return reply.code(res.status).send(res.body);
}

function sendMapped(reply: FastifyReply, err: unknown): FastifyReply {
  const mapped = toCcxtError(err);
  if (!mapped) throw err;
  logMappedUpstreamError(reply.log, err, mapped);
  return sendCcxt(reply, mapped);
}

export function bpsToRate(bps: number): string {
  if (!Number.isInteger(bps) || bps < 0) return '0';
  const whole = Math.floor(bps / 10_000);
  const frac = bps % 10_000;
  if (frac === 0) return String(whole);
  return `${whole}.${String(frac).padStart(4, '0')}`.replace(/0+$/, '');
}

export function decimalPlaces(amount: string): number {
  const dot = amount.indexOf('.');
  if (dot < 0) return 0;
  const frac = amount.slice(dot + 1).replace(/0+$/, '');
  return frac.length;
}

function presentMarketHours(schedule: TradingSchedule):
  | {
      kind: 'continuous';
    }
  | {
      kind: 'sessions';
      timezone: string;
      windows: ReadonlyArray<{ open: { day: number; time: string }; close: { day: number; time: string } }>;
      holidays: readonly string[];
    } {
  if (schedule.kind === 'continuous') return { kind: 'continuous' };
  return {
    kind: 'sessions',
    timezone: schedule.timezone,
    windows: schedule.windows.map((w) => ({
      open: { day: w.open.day, time: w.open.time },
      close: { day: w.close.day, time: w.close.time },
    })),
    holidays: [...schedule.holidays],
  };
}

function sessionStateForMarket(
  market: Pick<Market, 'schedule'>,
  atMs: number,
): {
  sessionOpen: boolean;
  nextSessionChange: { open: boolean; timestamp: number; datetime: string } | null;
  hours: ReturnType<typeof presentMarketHours>;
  schedule: Market['schedule'];
} {
  const scheduleKey = market.schedule;
  if (!isScheduleKey(scheduleKey)) {
    return {
      schedule: scheduleKey,
      sessionOpen: false,
      nextSessionChange: null,
      hours: {
        kind: 'sessions',
        timezone: 'UTC',
        windows: [{ open: { day: 0, time: '00:00' }, close: { day: 0, time: '00:00' } }],
        holidays: [],
      },
    };
  }
  const schedule = TRADING_SCHEDULES[scheduleKey];
  if (!schedule) {
    return {
      schedule: scheduleKey,
      sessionOpen: false,
      nextSessionChange: null,
      hours: {
        kind: 'sessions',
        timezone: 'UTC',
        windows: [{ open: { day: 0, time: '00:00' }, close: { day: 0, time: '00:00' } }],
        holidays: [],
      },
    };
  }

  const at = new Date(atMs);
  const sessionOpen = isScheduleOpen(schedule, at);
  const next = nextScheduleTransition(schedule, at);
  return {
    schedule: scheduleKey,
    sessionOpen,
    nextSessionChange: next
      ? {
          open: next.open,
          timestamp: next.at.getTime(),
          datetime: next.at.toISOString(),
        }
      : null,
    hours: presentMarketHours(schedule),
  };
}

export const OPEN_POSITION_GATES_NOTE =
  'caller price 400 · cross margin 400 · leverage required 400 (no silent 1x) · unnamed profit pot 403 NotSupported';

export type ListingStatus = 'open' | 'upcoming' | 'delisting' | 'delisted' | 'halted';

export function listingStatusOf(market: Pick<Market, 'status' | 'delistsAt'>): ListingStatus {
  switch (market.status) {
    case 'active':
      return 'open';
    case 'pending':
      return 'upcoming';
    case 'halted':
      return 'halted';
    case 'delisted':
      return market.delistsAt instanceof Date && !Number.isNaN(market.delistsAt.getTime()) ? 'delisting' : 'delisted';
  }
}

export function openingWindowEndsAtOf(market: Pick<Market, 'openingWindowEndsAt'>, nowMs: number): string | null {
  const ends = market.openingWindowEndsAt;
  return ends instanceof Date && !Number.isNaN(ends.getTime()) && ends.getTime() > nowMs ? ends.toISOString() : null;
}

export function orderableForListedMarket(market: Market, futuresOrderable: boolean, nowMs: number = Date.now()): boolean {
  if (market.status !== 'active') return false;
  if (market.kind === 'options') return market.paper === true;
  if (market.kind === 'futures') {
    if (market.futuresContractStyle === 'dated') {
      const expiry = market.futuresExpiryAt;
      if (!(expiry instanceof Date) || Number.isNaN(expiry.getTime())) return false;
      if (nowMs >= expiry.getTime()) return false;
    }
    return futuresOrderable === true;
  }
  if (isFxProduct(market)) return false;
  return true;
}

export function presentCcxtMarket(
  market: Market,
  nowMs: number = Date.now(),
  flags: {
    readonly futuresOrderable?: boolean;
    readonly futuresMaxLeverage?: string | null;
    readonly lifecycle?: MarketStateSnapshot | null;
    readonly pairRules?: PairRules | null;
    readonly pairHalt?: PairHalt | null;
    readonly maintenance?: UpcomingMaintenance;
    readonly feeRates?: { readonly makerBps: number; readonly takerBps: number } | null;
  } = {},
) {
  const tick = formatAmount(market.tickSize);
  const lot = formatAmount(market.lotSize);
  const isSpot = market.kind === 'spot';
  const dated = market.kind === 'futures' && market.futuresContractStyle === 'dated';
  const expiryAt = dated ? market.futuresExpiryAt : market.option?.expiryAt;
  const listedExpiry = expiryAt instanceof Date && !Number.isNaN(expiryAt.getTime()) ? expiryAt : null;
  const type = dated
    ? ('future' as const)
    : market.kind === 'futures'
      ? ('swap' as const)
      : market.kind === 'options'
        ? ('option' as const)
        : ('spot' as const);
  const session = sessionStateForMarket(market, nowMs);
  const isFutures = market.kind === 'futures';
  const family = isFutures ? (market.futuresFamily ?? null) : null;
  const settleAsset = isFutures ? (market.futuresSettleAsset ?? null) : null;

  return {
    id: market.id,
    symbol: market.symbol,
    base: market.baseAsset,
    quote: market.quoteAsset,
    settle: settleAsset,
    baseId: market.baseAsset,
    quoteId: market.quoteAsset,
    type,
    spot: isSpot,
    swap: market.kind === 'futures' && !dated,
    future: dated,
    option: market.kind === 'options',
    contract: !isSpot,
    linear: family === null ? (null as boolean | null) : family === 'linear',
    inverse: family === null ? (null as boolean | null) : family === 'inverse',
    family: family as 'linear' | 'inverse' | null,
    settleAsset: settleAsset as string | null,
    premarket: isPremarket(market),
    active: market.status === 'active',
    listing: listingStatusOf(market),
    delistsAt: market.status === 'delisted' && market.delistsAt instanceof Date ? market.delistsAt.toISOString() : (null as string | null),
    openingWindowEndsAt: openingWindowEndsAtOf(market, nowMs),
    zone: market.zone === 'higher_risk' ? ('higher_risk' as const) : null,
    zoneOrderCap:
      market.zone === 'higher_risk' && market.zoneOrderCap != null ? formatAmount(market.zoneOrderCap) : (null as string | null),
    orderable: orderableForListedMarket(
      market,
      flags.futuresOrderable === true && flags.futuresMaxLeverage != null && flags.futuresMaxLeverage.trim() !== '',
      nowMs,
    ),
    paper: market.paper === true,
    test: market.test === true,
    displayName: market.displayName ?? market.symbol,
    markFeed: market.test === true ? (market.testFixture?.markFeed ?? null) : null,
    liquidationPolicy: market.test === true ? (market.testFixture?.liquidationPolicy ?? null) : null,
    assetClass: market.assetClass,
    ...(isFxProduct(market) ? { product: 'fx' as const, degrade: fxNamedDegrade() } : {}),
    schedule: session.schedule,
    sessionOpen: session.sessionOpen,
    nextSessionChange: session.nextSessionChange,
    hours: session.hours,
    lifecycle: publicMarketLifecycle(flags.lifecycle),
    lifecycleReasonCode: flags.lifecycle?.reasonCode ?? null,
    upcomingMaintenance: flags.maintenance ?? ({ status: 'unavailable' } as const),
    pairRules: flags.pairRules ?? null,
    pairHalt: flags.pairHalt ?? null,
    taker: flags.feeRates ? bpsToRate(flags.feeRates.takerBps) : (null as string | null),
    maker: flags.feeRates ? bpsToRate(flags.feeRates.makerBps) : (null as string | null),
    contractSize: (isFutures || market.option) && market.contractSize != null ? formatAmount(market.contractSize) : (null as string | null),
    expiry: listedExpiry ? listedExpiry.getTime() : (null as number | null),
    expiryDatetime: listedExpiry ? listedExpiry.toISOString() : (null as string | null),
    strike: market.option ? formatAmount(market.option.strike) : (null as string | null),
    optionType: market.option?.type ?? (null as 'call' | 'put' | null),
    precisionMode: 'TICK_SIZE' as const,
    precision: {
      amount: lot,
      price: tick,
    },
    limits: {
      amount: {
        min: formatAmount(market.minQty),
        max: market.maxQty === null ? null : formatAmount(market.maxQty),
      },
      price: { min: tick, max: null as string | null },
      cost: {
        min: flags.pairRules?.minNotional === PAIR_RULE_NOT_SET ? null : (flags.pairRules?.minNotional ?? formatAmount(market.minNotional)),
        max: null as string | null,
      },
      leverage: {
        min: null as string | null,
        max:
          market.kind !== 'futures'
            ? null
            : market.test === true && market.testFixture?.leverageCap
              ? market.testFixture.leverageCap
              : (flags.futuresMaxLeverage ?? null),
      },
    },
  };
}

export function presentOrderBook(symbol: string, depth: EngineDepth, nowMs: number) {
  return {
    symbol,
    bids: depth.bids.map(([p, q]) => [p, q] as [string, string]),
    asks: depth.asks.map(([p, q]) => [p, q] as [string, string]),
    timestamp: nowMs,
    datetime: new Date(nowMs).toISOString(),
    nonce: depth.sequence,
  };
}

function spreadOf(bid: readonly [string, string] | null, ask: readonly [string, string] | null): string | null {
  if (!bid || !ask) return null;
  return formatAmount(parseAmount(ask[0]) - parseAmount(bid[0]));
}

export function presentTicker(
  symbol: string,
  depth: EngineDepth,
  last: PublicTapePrint | null,
  nowMs: number,
  stats?: TickerStats24h | null,
  opts: { sparkline?: boolean } = {},
) {
  const bestBid = depth.bids[0] ?? null;
  const bestAsk = depth.asks[0] ?? null;
  const lastPrice = last ? formatAmount(last.price) : null;
  const open = stats?.open ?? null;
  const change = last && open !== null ? last.price - open : null;
  const percentage = change !== null && open !== null ? percentageOf(change, open) : null;
  const dec = (v: Amount | null | undefined) => (v === null || v === undefined ? null : formatAmount(v));

  return {
    symbol,
    timestamp: nowMs,
    datetime: new Date(nowMs).toISOString(),
    high: dec(stats?.high),
    low: dec(stats?.low),
    bid: bestBid ? bestBid[0] : null,
    bidVolume: bestBid ? bestBid[1] : null,
    ask: bestAsk ? bestAsk[0] : null,
    askVolume: bestAsk ? bestAsk[1] : null,
    vwap: dec(stats?.vwap),
    open: dec(open),
    close: lastPrice,
    last: lastPrice,
    previousClose: null as string | null,
    change: dec(change),
    percentage: dec(percentage),
    average: null as string | null,
    baseVolume: dec(stats?.baseVolume),
    quoteVolume: dec(stats?.quoteVolume),
    spread: spreadOf(bestBid, bestAsk),
    windowStart: stats?.windowStart ?? (null as number | null),
    ...(opts.sparkline ? { sparkline: (stats?.sparkline ?? []).map((v) => formatAmount(v)) } : {}),
  };
}

export function presentPublicTrade(symbol: string, print: PublicTapePrint) {
  const ts = print.ts.getTime();
  return {
    id: print.id,
    order: null as string | null,
    timestamp: ts,
    datetime: new Date(ts).toISOString(),
    symbol,
    type: null as string | null,
    side: print.side,
    takerOrMaker: null as 'taker' | 'maker' | null,
    price: formatAmount(print.price),
    amount: formatAmount(print.qty),
    cost: formatAmount(print.quoteAmount),
    fee: null as { cost: string; currency: string; rate: string | null } | null,
  };
}

function presentOhlcv(candle: Candle): [number, string, string, string, string, string] {
  return [
    candle.openTimeMs,
    formatAmount(candle.open),
    formatAmount(candle.high),
    formatAmount(candle.low),
    formatAmount(candle.close),
    formatAmount(candle.volume),
  ];
}

export function parsePublicRestLimit(raw: unknown, max: number): number | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (trimmed === '' || !/^\d+$/.test(trimmed)) return undefined;
  const n = Number(trimmed);
  if (!Number.isInteger(n) || n < 1 || n > max) return undefined;
  return n;
}

const MAX_DATE_MS = 8_640_000_000_000_000;

function parseSince(raw: unknown): { ok: true; sinceMs?: number } | { ok: false; message: string } {
  if (raw === undefined || raw === null || raw === '') return { ok: true, sinceMs: undefined };
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0 || n > MAX_DATE_MS) {
    return { ok: false, message: 'since must be a non-negative unix timestamp in milliseconds' };
  }
  return { ok: true, sinceMs: Math.floor(n) };
}

export function registerPublicRest(app: FastifyInstance, deps: PublicRestDeps): void {
  const now = deps.now ?? (() => Date.now());

  app.get('/api/v1/time', publicRead, async (_req, reply) => {
    return reply.code(200).send({ serverTime: now() });
  });

  app.get('/api/v1/capabilities', publicRead, async (_req, reply) => {
    logRefusalSpec('paperListPolicy');
    logRefusalSpec('trade.leverage_too_high');
    const { CCXT_CAPABILITY_MATRIX, CCXT_REFUSE_ARMS } = await import('./ccxt-capability-matrix.js');
    const planes = readTradePlanes(process.env);
    return reply.code(200).send({
      asOfMs: now(),
      spot: planes.spot,
      futures: planes.futures,
      routes: CCXT_CAPABILITY_MATRIX,
      refuseArms: CCXT_REFUSE_ARMS,
      notes: {
        paperListPolicy: 'Paper markets stay listed with paper:true. Hiding them from this list is a separate product decision.',
        rateLimit: {
          enforcedBy: 'edge',
          publicPerMinute: RATE_LIMITS.publicPerMinute,
          privatePerMinute: RATE_LIMITS.privatePerMinute,
          windowMs: 60_000,
        },
        neverInvent: 'mids, funding rates, candles, leverage live re-set',
        openPositionGates: OPEN_POSITION_GATES_NOTE,
        algo: presentAlgoCapabilityNote(deps.algo ?? {}),
        futures: presentFuturesJobsCapabilityNote(deps.futures ?? {}),
      },
    });
  });

  app.get<{ Querystring: { symbol?: string } }>('/api/v1/order-types', publicRead, async (req, reply) => {
    if (!deps.venueSpotMarkets) return reply.code(200).send(spotOrderTypes());
    let listed: readonly VenueSpotMarketOrderCapabilities[];
    try {
      listed = await deps.venueSpotMarkets();
    } catch {
      return sendCcxt(reply, {
        status: 503,
        body: {
          code: 'ExchangeNotAvailable',
          message: 'The venue’s spot markets could not be read just now',
          intafacedCode: 'trade.venue.venue_down',
        },
      });
    }
    const spot = listed.filter((m) => m.kind === 'spot');
    const wanted = typeof req.query.symbol === 'string' ? req.query.symbol.trim() : '';
    const market = wanted ? spot.find((m) => m.symbol === wanted) : spot[0];
    if (!market) {
      return sendCcxt(
        reply,
        wanted
          ? badRequest(`${wanted} is not a listed venue spot market`, 'trade.venue.unknown_market')
          : {
              status: 503,
              body: {
                code: 'ExchangeNotAvailable',
                message: 'No venue spot market is listed right now',
                intafacedCode: 'trade.venue.not_offered',
              },
            },
      );
    }
    return reply.code(200).send(venueSpotOrderTypes(market));
  });

  app.get('/api/v1/futures/margin-modes', publicRead, async (_req, reply) =>
    reply.code(200).send({
      modes: NAMED_MARGIN_MODES.map((mode) => {
        const check = checkMarginModeForFuturesOpen(mode);
        return check.ok
          ? { mode, offered: true, code: null, reason: null }
          : { mode, offered: false, code: check.code, reason: check.reason };
      }),
    }),
  );

  app.get<{ Querystring: { limit?: string } }>('/api/v1/futures/order-types', publicRead, async (req, reply) => {
    const limit = parsePublicRestLimit(req.query.limit, MAX_MARKETS);
    if (limit === undefined) {
      return sendCcxt(reply, badRequest('order-types limit is unset — refuse to invent a market window', TRADE_MARKETS_LIMIT_UNSET));
    }
    const { buildFuturesOrderTypeCatalogue } = await import('./futures/order-type-catalogue.js');
    const markets = (await deps.markets(limit)).filter(
      (m) => m.kind === 'futures' && visibleOnPublicBoard(m, deps.futuresTestSeed === true),
    );
    return reply.code(200).send({
      asOfMs: now(),
      markets: markets.map((m) =>
        buildFuturesOrderTypeCatalogue(m.symbol, undefined, { throughBook: deps.futuresMatchingEnabled === true }),
      ),
    });
  });

  app.get<{ Querystring: { symbol?: string } }>('/api/v1/charts/owner-values', publicRead, async (req, reply) => {
    const reader = deps.chartOwnerValues;
    if (!reader) {
      return sendCcxt(reply, {
        status: 503,
        body: {
          code: 'ExchangeNotAvailable',
          message: 'charts owner values are not wired on this service',
          intafacedCode: 'trade.charts_owner_values_unconfigured',
        },
      });
    }
    const symbol = typeof req.query.symbol === 'string' ? req.query.symbol.trim() : '';
    try {
      let dataClass: string | null = null;
      if (symbol !== '') {
        if (symbol.length > 64) return sendCcxt(reply, badSymbol(symbol));
        const market = await deps.marketBySymbol(symbol);
        if (!market) return sendCcxt(reply, badSymbol(symbol));
        dataClass = await reader.dataClassFor(market.symbol);
      }
      const values = await reader.scalars();
      return reply.code(200).send({ ...values, dataClass });
    } catch (err) {
      return sendMapped(reply, err);
    }
  });

  app.get<{ Querystring: { limit?: string } }>('/api/v1/markets', publicRead, async (req, reply) => {
    const limit = parsePublicRestLimit(req.query.limit, MAX_MARKETS);
    if (limit === undefined) {
      return sendCcxt(reply, badRequest('markets limit is unset — refuse to invent 50', TRADE_MARKETS_LIMIT_UNSET));
    }
    const markets = (await deps.markets(limit)).filter((m) => visibleOnPublicBoard(m, deps.futuresTestSeed === true));
    const ts = now();
    const futuresOrderable = deps.futures?.orderableEnabled === true;
    let rulesFailed = false;
    const failRules = (err: unknown) => {
      rulesFailed = true;
      (deps.onPairRulesReadError ?? ((e) => req.log.warn({ err: e }, 'pair rules read failed; pairRules null')))(err);
    };
    let batchedRisk: ReadonlyMap<string, PairRisk> | null = null;
    let batchedRules: ReadonlyMap<string, PairRules> | null = null;
    try {
      if (deps.pairRiskForMarkets) batchedRisk = await deps.pairRiskForMarkets(markets);
      else if (deps.pairRulesForMarkets) batchedRules = await deps.pairRulesForMarkets(markets);
    } catch (err) {
      failRules(err);
    }
    const rulesFor = async (m: Market): Promise<PairRules | null> => {
      if (rulesFailed) return null;
      if (batchedRisk) return batchedRisk.get(m.id)?.rules ?? null;
      if (batchedRules) return batchedRules.get(m.id) ?? null;
      if (!deps.pairRulesForMarket) return null;
      try {
        return await deps.pairRulesForMarket(m);
      } catch (err) {
        failRules(err);
        return null;
      }
    };
    const board = deps.maintenanceBoard ? await deps.maintenanceBoard() : null;
    let feeRates: ReadonlyMap<string, { makerBps: number; takerBps: number }> | null = null;
    if (deps.publishedFeeRates) {
      try {
        feeRates = await deps.publishedFeeRates(markets);
      } catch (err) {
        req.log.warn({ err }, 'GET /api/v1/markets: fee schedule read failed; taker/maker null');
      }
    }
    const presented = await Promise.all(
      markets.map(async (m) =>
        presentCcxtMarket(m, ts, {
          maintenance: upcomingMaintenanceFor(m.symbol, board, new Date(ts)),
          futuresOrderable,
          futuresMaxLeverage: deps.futures?.maxLeverage ?? null,
          lifecycle: deps.lifecycleForMarket ? await deps.lifecycleForMarket(m) : null,
          pairRules: await rulesFor(m),
          pairHalt: !rulesFailed && batchedRisk ? (batchedRisk.get(m.id)?.halt ?? null) : null,
          feeRates: feeRates?.get(m.symbol) ?? null,
        }),
      ),
    );
    return reply.code(200).send(presented);
  });

  const rulebookRead = (which: 'current' | 'versions') => async (_req: unknown, reply: FastifyReply) => {
    const unavailable = { error: 'the published rulebook is not readable', code: 'trade.rulebook_unavailable' };
    if (!deps.rulebook) return reply.code(503).send(unavailable);
    try {
      const body = await deps.rulebook(which);
      if (!body || typeof body !== 'object') return reply.code(503).send(unavailable);
      return reply.code(200).send(body);
    } catch {
      return reply.code(503).send(unavailable);
    }
  };
  app.get('/api/v1/rulebook', publicRead, rulebookRead('current'));
  app.get('/api/v1/rulebook/versions', publicRead, rulebookRead('versions'));

  app.get<{ Params: { symbol: string } }>('/api/v1/market-halt/:symbol', publicRead, async (req, reply) => {
    const symbol = decodeURIComponent(req.params.symbol);
    const market = await deps.marketBySymbol(symbol);
    if (!market) return sendCcxt(reply, badSymbol(symbol));
    const unavailable = { error: 'matching halt state is not readable', code: 'trade.book_halt_unavailable' };
    if (!deps.bookHalt) return reply.code(503).send(unavailable);
    try {
      const halt = await deps.bookHalt(market);
      const haltedSince = halt.halted ? isoOrNull(halt.haltedSince) : null;
      const venueHaltedSince = halt.venueHalted ? isoOrNull(halt.venueHaltedSince) : null;
      return reply
        .code(200)
        .send({ symbol, halted: halt.halted, venueHalted: halt.venueHalted, haltedSince, venueHaltedSince, serverTime: now() });
    } catch {
      return reply.code(503).send(unavailable);
    }
  });

  app.get<{ Params: { symbol: string } }>('/api/v1/market-lifecycle/:symbol', publicRead, async (req, reply) => {
    const symbol = decodeURIComponent(req.params.symbol);
    const market = await deps.marketBySymbol(symbol);
    if (!market) return sendCcxt(reply, badSymbol(symbol));
    if (!deps.lifecycleForMarket) {
      return reply.code(503).send({
        error: 'market lifecycle authority is not configured',
        code: 'trade.lifecycle_authority_unavailable',
        state: 'REFUSED',
        recovery: { required: true, evidenceRefs: [] },
      });
    }
    const snapshot = await deps.lifecycleForMarket(market);
    if (!snapshot) {
      return reply.code(503).send({
        error: 'market lifecycle authority returned no evidence',
        code: 'trade.lifecycle_authority_unavailable',
        state: 'REFUSED',
        recovery: { required: true, evidenceRefs: [] },
      });
    }
    const board = deps.maintenanceBoard ? await deps.maintenanceBoard() : null;
    return reply.code(200).send({ ...snapshot, upcomingMaintenance: upcomingMaintenanceFor(market.symbol, board, new Date(now())) });
  });

  app.get<{ Params: { symbol: string }; Querystring: { limit?: string } }>('/api/v1/orderbook/:symbol', publicRead, async (req, reply) => {
    const symbol = decodeURIComponent(req.params.symbol);
    const market = await deps.marketBySymbol(symbol);
    if (!market) return sendCcxt(reply, badSymbol(symbol));

    const limit = parsePublicRestLimit(req.query.limit, MAX_DEPTH);
    if (limit === undefined) {
      return sendCcxt(reply, badRequest('orderbook limit is unset — refuse to invent 50', TRADE_ORDERBOOK_LIMIT_UNSET));
    }
    try {
      const depth = await deps.depth(market.id, limit);
      return reply.code(200).send(presentOrderBook(market.symbol, depth, now()));
    } catch (err) {
      return sendMapped(reply, err);
    }
  });

  app.get<{ Params: { symbol: string } }>('/api/v1/ticker/:symbol', publicRead, async (req, reply) => {
    const symbol = decodeURIComponent(req.params.symbol);
    const market = await deps.marketBySymbol(symbol);
    if (!market) return sendCcxt(reply, badSymbol(symbol));

    try {
      const ts = now();
      const [depth, tape] = await Promise.all([deps.depth(market.id, 1), deps.publicTape(market.id, 1)]);
      const printed = tape[0] ? new Map([[market.id, tape[0].ts.getTime()]]) : undefined;
      const stats = deps.tickerStats ? await deps.tickerStats([market.id], ts, printed).catch(() => undefined) : undefined;
      return reply.code(200).send(presentTicker(market.symbol, depth, tape[0] ?? null, ts, stats?.get(market.id) ?? null));
    } catch (err) {
      return sendMapped(reply, err);
    }
  });

  app.get<{ Querystring: { limit?: string } }>('/api/v1/tickers', publicRead, async (req, reply) => {
    const limit = parsePublicRestLimit(req.query.limit, MAX_MARKETS);
    if (limit === undefined) {
      return sendCcxt(reply, badRequest('tickers limit is unset — refuse to invent 500', TRADE_TICKERS_LIMIT_UNSET));
    }
    const markets = await deps.markets(limit);
    const ts = now();
    const books: Array<{ market: Market; depth: EngineDepth; last: PublicTapePrint | null }> = [];
    await Promise.all(
      markets.map(async (market) => {
        let depth: EngineDepth;
        try {
          depth = await deps.depth(market.id, 1);
        } catch (err) {
          if (err instanceof MatchingUnavailableError || err instanceof MatchingNoBookError) return;
          throw err;
        }
        const tape = await deps.publicTape(market.id, 1);
        books.push({ market, depth, last: tape[0] ?? null });
      }),
    );
    const printed = new Map(books.flatMap((b) => (b.last ? [[b.market.id, b.last.ts.getTime()] as const] : [])));
    const stats = deps.tickerStats
      ? await deps
          .tickerStats(
            markets.map((m) => m.id),
            ts,
            printed,
          )
          .catch(() => undefined)
      : undefined;

    const out: Record<string, ReturnType<typeof presentTicker>> = {};
    const byId = new Map(books.map((b) => [b.market.id, b]));
    for (const market of markets) {
      const book = byId.get(market.id);
      if (book)
        out[market.symbol] = presentTicker(market.symbol, book.depth, book.last, ts, stats?.get(market.id) ?? null, { sparkline: true });
    }

    return reply.code(200).send(out);
  });

  app.get<{ Querystring: { limit?: string } }>('/api/v1/spreads', publicRead, async (req, reply) => {
    const limit = parsePublicRestLimit(req.query.limit, MAX_MARKETS);
    if (limit === undefined) {
      return sendCcxt(reply, badRequest('spreads limit is unset — refuse to invent one', 'trade.spreads_limit_unset'));
    }
    const markets = await deps.markets(limit);
    const ts = now();
    const out: Array<{ symbol: string; bid: string | null; ask: string | null; spread: string | null; timestamp: number }> = [];
    await Promise.all(
      markets.map(async (market) => {
        let depth: EngineDepth;
        try {
          depth = await deps.depth(market.id, 1);
        } catch (err) {
          if (err instanceof MatchingUnavailableError || err instanceof MatchingNoBookError) return;
          throw err;
        }
        const bid = depth.bids[0] ?? null;
        const ask = depth.asks[0] ?? null;
        out.push({ symbol: market.symbol, bid: bid ? bid[0] : null, ask: ask ? ask[0] : null, spread: spreadOf(bid, ask), timestamp: ts });
      }),
    );
    out.sort((a, b) => a.symbol.localeCompare(b.symbol));
    return reply.code(200).send(out);
  });

  app.get<{ Params: { symbol: string }; Querystring: { limit?: string; since?: string } }>(
    '/api/v1/trades/:symbol',
    publicRead,
    async (req, reply) => {
      const symbol = decodeURIComponent(req.params.symbol);
      const market = await deps.marketBySymbol(symbol);
      if (!market) return sendCcxt(reply, badSymbol(symbol));

      const limit = parsePublicRestLimit(req.query.limit, MAX_TRADES);
      if (limit === undefined) {
        return sendCcxt(reply, badRequest('trades limit is unset — refuse to invent 100', TRADE_TRADES_LIMIT_UNSET));
      }
      const sinceParsed = parseSince(req.query.since);
      if (!sinceParsed.ok) return sendCcxt(reply, badRequest(sinceParsed.message, 'trade.invalid_since'));
      const tape = await deps.publicTape(market.id, limit, sinceParsed.sinceMs);
      return reply.code(200).send(tape.map((print) => presentPublicTrade(market.symbol, print)));
    },
  );

  app.get<{
    Params: { symbol: string };
    Querystring: { timeframe?: string; since?: string; limit?: string };
  }>('/api/v1/ohlcv/:symbol', publicRead, async (req, reply) => {
    const symbol = decodeURIComponent(req.params.symbol);
    const market = await deps.marketBySymbol(symbol);
    if (!market) return sendCcxt(reply, badSymbol(symbol));

    const rawTf = typeof req.query.timeframe === 'string' ? req.query.timeframe.trim() : '';
    if (rawTf === '') {
      return sendCcxt(reply, badRequest('ohlcv timeframe is unset — refuse to invent 1m', TRADE_OHLCV_TIMEFRAME_UNSET));
    }
    const tf = timeframeSchema.safeParse(rawTf);
    if (!tf.success) {
      return sendCcxt(reply, badRequest(`timeframe must be one of: ${TIMEFRAMES.join(', ')}`, 'trade.invalid_timeframe'));
    }

    const sinceParsed = parseSince(req.query.since);
    if (!sinceParsed.ok) return sendCcxt(reply, badRequest(sinceParsed.message, 'trade.invalid_since'));
    const limit = parsePublicRestLimit(req.query.limit, MAX_CANDLES);
    if (limit === undefined) {
      return sendCcxt(reply, badRequest('ohlcv limit is unset — refuse to invent 500', TRADE_OHLCV_LIMIT_UNSET));
    }

    try {
      const gate = deps.chartFeedGate ? await deps.chartFeedGate(market.symbol) : ({ kind: 'serve', until: null } as const);
      if (gate.kind === 'refuse') {
        return sendCcxt(reply, { status: 503, body: { code: 'ExchangeNotAvailable', message: gate.message, intafacedCode: gate.code } });
      }
      const candles = await deps.candles(market.id, tf.data, limit, sinceParsed.sinceMs);
      const until = gate.until?.getTime() ?? null;
      const served = until === null ? candles : candles.filter((c) => c.openTimeMs < until);
      return reply.code(200).send(served.map(presentOhlcv));
    } catch (err) {
      return sendMapped(reply, err);
    }
  });

  app.get<{ Params: { symbol: string } }>('/api/v1/funding-rate/:symbol', publicRead, async (req, reply) => {
    const symbol = decodeURIComponent(req.params.symbol);
    const market = await deps.marketBySymbol(symbol);
    if (!market) return sendCcxt(reply, badSymbol(symbol));

    if (market.kind === 'spot') {
      return sendCcxt(reply, notSupported(`${market.symbol} is a spot market and has no funding rate`, 'trade.funding_rate_spot_market'));
    }

    if (!deps.fundingRateForMarket) {
      return sendCcxt(reply, notSupported(`funding rates are not served yet for ${market.symbol}`, 'trade.funding_rate_unavailable'));
    }
    const quote = await deps.fundingRateForMarket(market.id, market.symbol);
    if (!quote) {
      return sendCcxt(reply, notSupported(`no published funding rate for ${market.symbol}`, 'trade.funding_rate_unavailable'));
    }
    return reply.code(200).send({
      symbol: market.symbol,
      markPrice: quote.markPrice,
      indexPrice: quote.indexPrice,
      fundingRate: quote.fundingRate,
      fundingTimestamp: quote.fundingTimestamp,
      fundingDatetime: quote.fundingDatetime,
      nextFundingTimestamp: quote.nextFundingTimestamp,
    });
  });

  registerMarketAnalyticsRoute(app, {
    marketBySymbol: (symbol) => deps.marketBySymbol(symbol),
    publicTape: (marketId, limit, sinceMs) => deps.publicTape(marketId, limit, sinceMs),
    now: () => new Date(now()),
  });

  registerHistoryRestRoutes(app, deps.history);
}

export function fakeMarket(partial: {
  id?: string;
  symbol?: string;
  baseAsset?: string;
  quoteAsset?: string;
  kind?: Market['kind'];
  status?: Market['status'];
  tickSize?: Amount;
  lotSize?: Amount;
  minQty?: Amount;
  maxQty?: Amount | null;
  minNotional?: Amount;
  makerBps?: number;
  takerBps?: number;
  paper?: boolean;
  schedule?: Market['schedule'];
  assetClass?: Market['assetClass'];
  delistsAt?: Date | null;
  openingWindowEndsAt?: Date | null;
  zone?: Market['zone'];
  zoneOrderCap?: Amount | null;
}): Market {
  return {
    id: partial.id ?? '00000000-0000-4000-8000-000000000001',
    symbol: partial.symbol ?? 'BTC/USDT',
    baseAsset: partial.baseAsset ?? 'BTC',
    quoteAsset: partial.quoteAsset ?? 'USDT',
    kind: partial.kind ?? 'spot',
    tickSize: partial.tickSize ?? parseAmount('0.01'),
    lotSize: partial.lotSize ?? parseAmount('0.0001'),
    minQty: partial.minQty ?? parseAmount('0.0001'),
    maxQty: partial.maxQty === undefined ? null : partial.maxQty,
    minNotional: partial.minNotional ?? parseAmount('1'),
    status: partial.status ?? 'active',
    makerBps: partial.makerBps ?? 10,
    takerBps: partial.takerBps ?? 20,
    listedAt: null,
    assetClass: partial.assetClass ?? 'crypto',
    schedule: partial.schedule ?? 'crypto-24x7',
    paper: partial.paper ?? false,
    ...(partial.delistsAt !== undefined ? { delistsAt: partial.delistsAt } : {}),
    ...(partial.openingWindowEndsAt !== undefined ? { openingWindowEndsAt: partial.openingWindowEndsAt } : {}),
    ...(partial.zone !== undefined ? { zone: partial.zone } : {}),
    ...(partial.zoneOrderCap !== undefined ? { zoneOrderCap: partial.zoneOrderCap } : {}),
  };
}

export function fakePrint(partial: {
  id?: string;
  side?: PublicTapePrint['side'];
  price?: Amount;
  qty?: Amount;
  quoteAmount?: Amount;
  sequence?: number;
  ts?: Date;
}): PublicTapePrint {
  return {
    id: partial.id ?? '00000000-0000-4000-8000-0000000000aa',
    side: partial.side ?? 'buy',
    price: partial.price ?? parseAmount('100.5'),
    qty: partial.qty ?? parseAmount('1.2'),
    quoteAmount: partial.quoteAmount ?? parseAmount('120.6'),
    sequence: partial.sequence ?? 1,
    ts: partial.ts ?? new Date('2023-11-14T22:13:20.000Z'),
  };
}

function isoOrNull(value: unknown): string | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(value)) return null;
  return Number.isFinite(Date.parse(value)) ? value : null;
}
