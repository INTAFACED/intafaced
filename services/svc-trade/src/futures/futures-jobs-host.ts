import type { Env } from '../env.js';
import type { FuturesJobsConfig, FuturesJobsDeps } from './futures-jobs.js';
import { ownerLadderPolicy } from './futures-ladder-owner-gate.js';
import { publishedLiquidationLimitsFrom } from './liquidation-limits.js';

type TestOnlySlots = 'ownerSettlementPriceFor' | 'lastTradePrice' | 'markPrice' | 'datedSettlement';

type LiveFuturesJobsDeps = Omit<FuturesJobsDeps, TestOnlySlots>;

type FuturesJobsHostEnv = Pick<
  Env,
  | 'TRADE_FUTURES_MATCHING_ENABLED'
  | 'TRADE_FUTURES_LADDER_POLICY'
  | 'TRADE_FUTURES_JOBS_ENABLED'
  | 'TRADE_FUTURES_LIQ_INTERVAL_MS'
  | 'TRADE_FUTURES_LIQUIDATION_LIMITS'
  | 'TRADE_FUTURES_FUNDING_INTERVAL_MS'
  | 'TRADE_FUTURES_FUNDING_COMPUTER_POLL_MS'
  | 'TRADE_FUTURES_SETTLEMENT_FIXING'
>;

type FuturesJobsHostParts = Pick<
  FuturesJobsDeps,
  'sql' | 'ledger' | 'matching' | 'bus' | 'venueMarkSource' | 'markBookFor' | 'onError' | 'matchedLiquidation'
> &
  Pick<FuturesJobsConfig, 'liquidationFeeFraction' | 'fundingMarketIds' | 'fundingMaxAbsRate'>;

export function futuresJobsHostDeps(env: FuturesJobsHostEnv, parts: FuturesJobsHostParts): LiveFuturesJobsDeps {
  const { liquidationFeeFraction, fundingMarketIds, fundingMaxAbsRate, ...wired } = parts;
  return {
    ...wired,
    stampDepthReads: env.TRADE_FUTURES_MATCHING_ENABLED,
    ladderPolicy: ownerLadderPolicy(env.TRADE_FUTURES_LADDER_POLICY),
    config: {
      enabled: env.TRADE_FUTURES_JOBS_ENABLED,
      liqIntervalMs: env.TRADE_FUTURES_LIQ_INTERVAL_MS,
      liquidationFeeFraction,
      liquidationLimits: publishedLiquidationLimitsFrom(env.TRADE_FUTURES_LIQUIDATION_LIMITS),
      fundingIntervalMs: env.TRADE_FUTURES_FUNDING_INTERVAL_MS,
      fundingComputerPollMs: env.TRADE_FUTURES_FUNDING_COMPUTER_POLL_MS,
      fundingMarketIds,
      fundingMaxAbsRate,
      settlementFixing: env.TRADE_FUTURES_SETTLEMENT_FIXING,
    },
  };
}
