import type { Sql } from 'postgres';
import type { Timeframe } from '@intafaced/exchange-contract';
import { createJobHost, type JobHost } from '../futures/job-host.js';
import { materializeClosedCandles, queryCandlesFromFills } from './candles.js';

const TRADE_CANDLE_JOBS_TIMEFRAMES_UNSET = 'trade.candle_jobs_timeframes_unset' as const;
const TRADE_CANDLE_JOBS_LIMIT_UNSET = 'trade.candle_jobs_limit_unset' as const;
const CANDLE_JOBS_LIMIT_MAX = 1000;

class CandleJobsUnsetError extends Error {
  constructor(
    message: string,
    readonly code: typeof TRADE_CANDLE_JOBS_TIMEFRAMES_UNSET | typeof TRADE_CANDLE_JOBS_LIMIT_UNSET,
  ) {
    super(message);
    this.name = 'CandleJobsUnsetError';
  }
}

export interface CandleJobsConfig {
  enabled: boolean;
  intervalMs: number;
  marketIds: readonly string[];
  timeframes: readonly Timeframe[];
  limit?: number | null;
}

export interface CandleJobsTickResult {
  marketId: string;
  timeframe: Timeframe;
  candleCount: number;
  written: number;
}

export interface CandleJobsDeps {
  sql: Sql;
  config: CandleJobsConfig;
  now?: () => number;
  onError?: (name: string, err: unknown) => void;
  onResult?: (result: CandleJobsTickResult) => void;
}

export interface CandleJobsHandle {
  host: JobHost;
  stop(): void;
}

function publishedCandleJobsLimit(value: number | undefined | null): number {
  if (value === undefined || value === null || !Number.isInteger(value) || value < 1 || value > CANDLE_JOBS_LIMIT_MAX) {
    throw new CandleJobsUnsetError('candle jobs limit is unset — refuse to invent 500', TRADE_CANDLE_JOBS_LIMIT_UNSET);
  }
  return value;
}

export function startCandleJobs(deps: CandleJobsDeps): CandleJobsHandle {
  const host = createJobHost({ onError: deps.onError });

  if (!deps.config.enabled || deps.config.marketIds.length === 0) {
    return { host, stop: () => host.stopAll() };
  }

  if (deps.config.timeframes.length === 0) {
    throw new CandleJobsUnsetError('candle jobs timeframes are unset — refuse to invent 1m', TRADE_CANDLE_JOBS_TIMEFRAMES_UNSET);
  }

  const limit = publishedCandleJobsLimit(deps.config.limit);
  const now = deps.now ?? (() => Date.now());

  host.every('spot.candles', deps.config.intervalMs, async () => {
    for (const marketId of deps.config.marketIds) {
      if (!marketId.trim()) continue;
      for (const timeframe of deps.config.timeframes) {
        const candles = await queryCandlesFromFills(deps.sql, {
          marketId,
          timeframe,
          limit,
        });
        const written = await materializeClosedCandles(deps.sql, {
          marketId,
          timeframe,
          candles,
          nowMs: now(),
        });
        deps.onResult?.({ marketId, timeframe, candleCount: candles.length, written });
      }
    }
  });

  return { host, stop: () => host.stopAll() };
}
