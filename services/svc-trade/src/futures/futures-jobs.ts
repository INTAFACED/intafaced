import type { Sql } from 'postgres';
import { formatAmount, type Amount, type LedgerClient } from '@intafaced/ledger-client';
import type { RecipePoster } from '@intafaced/ledger-client/post-recipe';
import type { EventBus } from '@intafaced/events';
import type { MatchingClient } from '../spot/matching-client.js';
import { createJobHost, type JobHost } from './job-host.js';
import { runFundingTick } from './funding-tick.js';
import {
  ABANDONED_PARKED,
  runLiquidationTick,
  type DepthNotionalSource,
  type LiquidationTickResult,
  type MarkSource,
  type MatchedLiquidationPort,
} from './liquidation-tick.js';
import { depthNotionalSourceFromDepth, markSourceFromDepth } from './mark-from-depth.js';
import type { MarkBookResolver } from './mark-from-spot-index.js';
import { markSourcePrefer } from './mark-from-venue.js';
import { memoryFundingRateBook, preferFundingRateSource, type FundingRateEntry } from './funding-rate-source.js';
import {
  indexProviderFromFeed,
  indexHealthFromProvider,
  runFundingComputerJob,
  sqlFundingRatePeriodStore,
  sqlFundingSampleStore,
} from './funding-rate-computer.js';
import { currentFundingParams, currentIndexSources } from './funding-params.js';
import { notConnectedIndexFeed, type IndexFeed } from './index-construction.js';
import { markSourceWithConstruction, type MarkConstruction, type MarkConstructionInputs } from './mark-construction.js';
import type { VenueLatencyHealth } from './venue-latency-health.js';
import {
  sqlDatedSettlementMarketLoader,
  sqlDatedSettlementPorts,
  sqlFundingPositionLoader,
  sqlLiquidationPositionLoader,
} from './position-loaders.js';
import {
  sqlFundingMarginApplier,
  sqlFundingPeriodStore,
  sqlLiquidationAttemptStore,
  sqlLiquidationRungStore,
  sqlPositionCloser,
  sqlPositionReducer,
} from './tick-stores.js';
import {
  runDatedFuturesSettlementScan,
  type DatedFuturesSettlementJobResult,
  type DatedSettlementClaim,
  type DatedSettlementMarkets,
  type DatedSettlementPositions,
  type DatedSettlementRestingOrders,
} from './dated-futures-settlement.js';
import type { FuturesLadderPolicy } from './maintenance-ladder.js';
import { sqlAcceptedMarkStore } from './accepted-mark.js';
import { durableMarginCallNotifier, sqlMarginCallStore, type MarginCallStore } from './margin-call-transport.js';
import {
  DEFAULT_FUTURES_MARK_POLICY,
  acceptableForMarking,
  type FuturesMarkProvenance,
  type PublishedLiquidationLimits,
} from './mark-policy.js';
import { liquidationJobAlerts } from './futures-jobs-health.js';
import { runPayoutTick } from './futures-payouts.js';

export interface FuturesJobsConfig {
  enabled: boolean;
  liqIntervalMs: number;
  liquidationFeeFraction?: Amount | null;
  liquidationLimits?: PublishedLiquidationLimits | null;
  fundingIntervalMs: number | null;
  fundingMarketIds: readonly string[];
  fundingComputerPollMs?: number | null;
  fundingMaxAbsRate: string | null;
  settlementFixing?: string | null;
}

export interface FuturesJobsDeps {
  sql: Sql;
  ledger: Pick<LedgerClient, 'balance'> & RecipePoster;
  matching: MatchingClient;
  bus: EventBus | null;
  config: FuturesJobsConfig;
  venueMarkSource?: MarkSource | null;
  markBookFor?: MarkBookResolver | null;
  stampDepthReads?: boolean;
  seedFundingRate?: (entry: FundingRateEntry) => void;
  indexFeed?: IndexFeed | null;
  venueHealth?: () => VenueLatencyHealth;
  markConstruction?: {
    selection: MarkConstruction | null;
    inputs: (request: { marketId: string; symbol?: string; at: Date }) => Promise<MarkConstructionInputs | null>;
  };
  now?: () => Date;
  onError?: (name: string, err: unknown) => void;
  ladderPolicy?: FuturesLadderPolicy;
  ownerSettlementPriceFor?: (marketId: string) => string | null | undefined | Promise<string | null | undefined>;
  lastTradePrice?: string | null;
  markPrice?: string | null;
  datedSettlement?: {
    markets?: DatedSettlementMarkets;
    positions?: DatedSettlementPositions;
    markClosed?: (positionId: string) => Promise<void>;
    claim?: DatedSettlementClaim;
    restingOrders?: DatedSettlementRestingOrders;
  };
  setIntervalFn?: typeof setInterval;
  clearIntervalFn?: typeof clearInterval;
  matchedLiquidation?: { readonly current: MatchedLiquidationPort | null };
}

export interface FuturesJobsHandle {
  host: JobHost;
  publishFundingRate: (entry: FundingRateEntry) => void;
  getPublishedRate: (marketId: string) => FundingRateEntry | null;
  markPrice: (marketId: string, at?: Date) => Promise<string | null>;
  publicMark: (marketId: string, symbol: string, at?: Date) => Promise<{ price: string; source: FuturesMarkProvenance } | null>;
  marks: MarkSource;
  marginCalls: MarginCallStore;
  ladderGate: { depth: DepthNotionalSource; policy?: FuturesLadderPolicy };
  alerts: ReturnType<typeof liquidationJobAlerts>;
  stop(): void;
}

export function reportLiquidationTick(tick: LiquidationTickResult, onError: (name: string, err: unknown) => void): void {
  for (const item of tick.items) {
    if (item.alert) {
      onError(
        'futures.liquidation',
        new Error(`${item.alert.code} positionId=${item.positionId} rungId=${item.alert.rungId} amount=${item.alert.amount}`),
      );
    }
    if (item.divergence) {
      onError(
        'futures.liquidation',
        new Error(
          `${item.divergence.code} positionId=${item.positionId} row=${item.divergence.row} pot=${item.divergence.pot} (the position row and the ledger collateral pot disagree; planned against the smaller)`,
        ),
      );
    }
    if (item.insuranceGrown) {
      onError(
        'futures.liquidation',
        new Error(
          `${item.insuranceGrown.code} positionId=${item.positionId} rungId=${item.insuranceGrown.rungId} amount=${item.insuranceGrown.amount} (a closing rung's loss was amended: the pot held less than planned, so the insurance fund paid this much more)`,
        ),
      );
    }
    if (item.lossShort) {
      onError(
        'futures.liquidation',
        new Error(
          `${item.lossShort.code} positionId=${item.positionId} rungId=${item.lossShort.rungId} amount=${item.lossShort.amount} (the loss was booked for less than planned: the pot held less)`,
        ),
      );
    }
    if (item.releaseShort) {
      onError(
        'futures.liquidation',
        new Error(
          `${item.releaseShort.code} positionId=${item.positionId} rungId=${item.releaseShort.rungId} amount=${item.releaseShort.amount} (the margin release was amended down to what the pot held)`,
        ),
      );
    }
    if (item.outcome === 'errored') {
      onError('futures.liquidation', new Error(`position ${item.positionId} errored (${item.reason}): ${item.summary ?? ''}`));
    } else if (item.outcome === 'skipped_already' && item.reason === ABANDONED_PARKED) {
      onError(
        'futures.liquidation',
        new Error(
          `liquidation parked: the latest rung was abandoned after its loss was booked (operator must reconcile, then mark the rung resolved) positionId=${item.positionId}`,
        ),
      );
    } else if (item.outcome === 'skipped_already') {
      onError(
        'futures.liquidation',
        new Error(`liquidation rung parked: claim exists but position still open (operator action needed) positionId=${item.positionId}`),
      );
    }
  }
}

export function reportDatedSettlement(
  results: readonly DatedFuturesSettlementJobResult[],
  onError: (name: string, err: unknown) => void,
): void {
  for (const result of results) {
    if (result.status === 'resting_cancel_failed') {
      for (const item of result.failed) {
        onError('futures.dated_settlement', new Error(`${item.code} marketId=${result.marketId} orderId=${item.orderId}: ${item.message}`));
      }
      continue;
    }
    if (result.status !== 'settled') continue;
    for (const item of result.unsettled) {
      onError('futures.dated_settlement', new Error(`${item.code} positionId=${item.positionId}: ${item.message}`));
    }
  }
}

export function startFuturesJobs(deps: FuturesJobsDeps): FuturesJobsHandle {
  const host = createJobHost({
    onError: deps.onError,
    setIntervalFn: deps.setIntervalFn,
    clearIntervalFn: deps.clearIntervalFn,
  });
  const rates = memoryFundingRateBook({ now: () => (deps.now ?? (() => new Date()))().getTime() });

  const publishFundingRate = (entry: FundingRateEntry) => {
    rates.set(entry);
    deps.seedFundingRate?.(entry);
  };

  const getPublishedRate = (marketId: string) => rates.peek(marketId);

  const markBook = async (marketId: string): Promise<string | null> => (deps.markBookFor ? deps.markBookFor(marketId) : marketId);
  const depthMarks = markSourceFromDepth(async (marketId) => {
    const book = await markBook(marketId);
    if (book === null) return null;
    const depth = await deps.matching.depth(book, 1);
    return deps.stampDepthReads ? { ...depth, observedAt: deps.now ? deps.now() : new Date() } : depth;
  });
  const baseMarks: MarkSource = deps.venueMarkSource ? markSourcePrefer(deps.venueMarkSource, depthMarks) : depthMarks;
  const marks: MarkSource = deps.markConstruction
    ? markSourceWithConstruction(baseMarks, deps.markConstruction.selection, deps.markConstruction.inputs)
    : baseMarks;

  const ladderGate = {
    depth: depthNotionalSourceFromDepth(async (marketId) => {
      const book = await markBook(marketId);
      return book === null ? null : deps.matching.depth(book, 1);
    }),
    policy: deps.ladderPolicy,
  };

  const markPrice = async (marketId: string, at?: Date) => marks.markPrice({ marketId, at: at ?? (deps.now ? deps.now() : new Date()) });
  const publicMark = async (marketId: string, symbol: string, at?: Date) => {
    if (!marks.quote) return null;
    const observedAt = at ?? (deps.now ? deps.now() : new Date());
    const quote = await marks.quote({ marketId, symbol, at: observedAt });
    if (!quote || !quote.provenance || !acceptableForMarking(quote, observedAt, DEFAULT_FUTURES_MARK_POLICY).ok) return null;
    return { price: formatAmount(quote.price), source: quote.provenance };
  };

  const marginCalls = sqlMarginCallStore(deps.sql);
  const notifyMarginCall = durableMarginCallNotifier(marginCalls);

  if (!deps.config.enabled) {
    return {
      host,
      publishFundingRate,
      getPublishedRate,
      markPrice,
      publicMark,
      marks,
      marginCalls,
      ladderGate,
      alerts: liquidationJobAlerts(false),
      stop: () => host.stopAll(),
    };
  }

  const liqLoader = sqlLiquidationPositionLoader(deps.sql);
  const attempts = sqlLiquidationAttemptStore(deps.sql);
  const rungs = sqlLiquidationRungStore(deps.sql);
  const closer = sqlPositionCloser(deps.sql, deps.bus);
  const fundLoader = sqlFundingPositionLoader(deps.sql);
  const periods = sqlFundingPeriodStore(deps.sql);
  const margins = sqlFundingMarginApplier(deps.sql);
  const acceptedMarks = sqlAcceptedMarkStore(deps.sql);

  const ladder = {
    ...ladderGate,
    reducer: sqlPositionReducer(deps.sql),
  };

  const datedMarkets = deps.datedSettlement?.markets ?? sqlDatedSettlementMarketLoader(deps.sql);
  const dated = deps.datedSettlement?.positions
    ? { positions: deps.datedSettlement.positions, claim: deps.datedSettlement.claim }
    : { ...sqlDatedSettlementPorts(deps.sql), ...(deps.datedSettlement?.claim && { claim: deps.datedSettlement.claim }) };

  const reportError = deps.onError ?? ((name: string, err: unknown) => console.error(`[job-host] ${name}`, err));

  host.every('futures.dated_settlement', deps.config.liqIntervalMs, async () => {
    const restingOrders = deps.datedSettlement?.restingOrders ?? deps.matchedLiquidation?.current?.expiredOrders;
    const results = await runDatedFuturesSettlementScan({
      now: deps.now ? deps.now() : new Date(),
      settlementFixingConfigured: deps.config.settlementFixing ?? '',
      ownerSettlementPriceFor: deps.ownerSettlementPriceFor,
      lastTradePrice: deps.lastTradePrice ?? null,
      markPrice: deps.markPrice ?? null,
      markets: datedMarkets,
      positions: dated.positions,
      ledger: deps.ledger,
      markClosed: deps.datedSettlement?.markClosed,
      claim: dated.claim,
      ...(restingOrders ? { restingOrders } : {}),
    });
    reportDatedSettlement(results, reportError);
  });

  host.every('futures.payouts', deps.config.liqIntervalMs, async () => {
    const tick = await runPayoutTick({ sql: deps.sql, ledger: deps.ledger });
    for (const item of tick.errored) reportError('futures.payouts', new Error(`profitId=${item.profitId}: ${item.message}`));
  });

  host.every('futures.liquidation', deps.config.liqIntervalMs, async () => {
    const tick = await runLiquidationTick({
      marks,
      positions: liqLoader,
      closer,
      attempts,
      rungs,
      acceptedMarks,
      ladder,
      ledger: deps.ledger,
      ...(deps.config.liquidationFeeFraction !== undefined ? { liquidationFeeFraction: deps.config.liquidationFeeFraction } : {}),
      now: deps.now,
      notifyMarginCall,
      publishedLiquidationLimits: deps.config.liquidationLimits ?? null,
      ...(deps.matchedLiquidation?.current
        ? { matched: deps.matchedLiquidation.current, increasingOrders: deps.matchedLiquidation.current.increasingOrders }
        : {}),
    });
    reportLiquidationTick(tick, reportError);
  });

  const computerPollMs = deps.config.fundingComputerPollMs ?? null;
  const computedRates = memoryFundingRateBook({ now: () => (deps.now ?? (() => new Date()))().getTime(), policy: { maxAgeMs: 0 } });
  const fundingSource = computerPollMs != null ? preferFundingRateSource(computedRates.source(), rates.source()) : rates.source();
  if (computerPollMs != null) {
    const indexProvider = indexProviderFromFeed({
      feed: deps.indexFeed ?? notConnectedIndexFeed(),
      sources: (marketId) => currentIndexSources(deps.sql, marketId),
      ...(deps.venueHealth ? { venueHealth: deps.venueHealth } : {}),
    });
    const computerDeps = {
      params: (marketId: string) => currentFundingParams(deps.sql, marketId),
      samples: sqlFundingSampleStore(deps.sql),
      periods: sqlFundingRatePeriodStore(deps.sql),
      indexHealth: indexHealthFromProvider(indexProvider),
      index: indexProvider,
      marks,
      publish: (entry: FundingRateEntry) => computedRates.set(entry),
      maxAbsRate: deps.config.fundingMaxAbsRate,
      now: deps.now,
    };
    for (const marketId of deps.config.fundingMarketIds) {
      if (!marketId.trim()) continue;
      host.every(`futures.funding_rate.${marketId}`, computerPollMs, async () => {
        await runFundingComputerJob(computerDeps, marketId);
      });
    }
  }

  const fundingIntervalMs = deps.config.fundingIntervalMs;
  if (fundingIntervalMs != null) {
    for (const marketId of deps.config.fundingMarketIds) {
      if (!marketId.trim()) continue;
      host.every(`futures.funding.${marketId}`, fundingIntervalMs, async () => {
        const result = await runFundingTick(
          {
            rates: fundingSource,
            positions: fundLoader,
            periods,
            ledger: deps.ledger,
            margins,
            maxAbsRate: deps.config.fundingMaxAbsRate,
            now: deps.now,
          },
          marketId,
        );
        if (result?.shortfalls && result.shortfalls.length > 0) {
          const detail = result.shortfalls.map((s) => `${s.payerPositionId}->${s.payeePositionId}:${s.amount}(${s.reason})`).join(',');
          reportError(
            `futures.funding.${marketId}`,
            new Error(`trade.funding_shortfall: period=${result.periodId ?? 'unknown'} count=${result.shortfalls.length} legs=${detail}`),
          );
        }
        if (result?.unrecoverablePeriods && result.unrecoverablePeriods.length > 0) {
          const detail = result.unrecoverablePeriods
            .map((p) => `${p.periodId}(${p.reason};members=${p.memberPositionIds.join('|')})`)
            .join(',');
          reportError(
            `futures.funding.${marketId}`,
            new Error(`trade.funding_unrecoverable_period: count=${result.unrecoverablePeriods.length} periods=${detail}`),
          );
        }
      });
    }
  }

  return {
    host,
    publishFundingRate,
    getPublishedRate,
    markPrice,
    publicMark,
    marks,
    marginCalls,
    ladderGate,
    alerts: liquidationJobAlerts(true),
    stop: () => host.stopAll(),
  };
}

export function parseFundingMarketIds(raw: string | undefined): string[] {
  if (raw == null || raw.trim() === '') return [];
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}
