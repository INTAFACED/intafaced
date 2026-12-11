import { formatAmount } from '@intafaced/ledger-client';
import { createJobHost, type JobHost } from '../futures/job-host.js';
import type { QuotedMarkSource } from '../futures/liquidation-tick.js';
import { MatchingNoBookError, MatchingUnavailableError, type EngineMarkResult } from './matching-client.js';

const TRADE_TRAILING_MARK_JOBS_INTERVAL_UNSET = 'trade.trailing_mark_jobs_interval_unset' as const;

class TrailingMarkJobsUnsetError extends Error {
  readonly code = TRADE_TRAILING_MARK_JOBS_INTERVAL_UNSET;
  constructor(message: string) {
    super(message);
    this.name = 'TrailingMarkJobsUnsetError';
  }
}

export interface TrailingMarkJobsConfig {
  enabled: boolean;
  intervalMs: number | null;
  marketIds: readonly string[];
}

export type TrailingMarkOutcome = 'posted' | 'no_mark' | 'refused' | 'unreachable';

export interface TrailingMarkTickResult {
  marketId: string;
  outcome: TrailingMarkOutcome;
  applied: boolean;
}

export interface TrailingMarkJobsDeps {
  config: TrailingMarkJobsConfig;
  source: QuotedMarkSource;
  postMark(marketId: string, mark: string): Promise<EngineMarkResult>;
  now?: () => Date;
  onError?: (name: string, err: unknown) => void;
  onResult?: (result: TrailingMarkTickResult) => void;
}

export interface TrailingMarkJobsHandle {
  host: JobHost;
  tick(): Promise<TrailingMarkTickResult[]>;
  stop(): void;
}

function publishedTrailingMarkInterval(value: number | null | undefined): number {
  if (value === undefined || value === null || !Number.isInteger(value) || value < 1) {
    throw new TrailingMarkJobsUnsetError('trailing mark interval is unset — refuse to invent a tick rate');
  }
  return value;
}

export function startTrailingMarkJobs(deps: TrailingMarkJobsDeps): TrailingMarkJobsHandle {
  const host = createJobHost({ onError: deps.onError });
  const now = deps.now ?? (() => new Date());
  const marketIds = deps.config.marketIds.filter((id) => id.trim().length > 0);

  async function tick(): Promise<TrailingMarkTickResult[]> {
    const results: TrailingMarkTickResult[] = [];
    for (const marketId of marketIds) {
      const result = await oneMarket(marketId);
      results.push(result);
      deps.onResult?.(result);
    }
    return results;
  }

  async function oneMarket(marketId: string): Promise<TrailingMarkTickResult> {
    let quote;
    try {
      quote = await deps.source.quote({ marketId, at: now() });
    } catch (err) {
      if (err instanceof MatchingNoBookError) return { marketId, outcome: 'no_mark', applied: false };
      deps.onError?.('spot.trailing_mark', err);
      return { marketId, outcome: 'unreachable', applied: false };
    }
    if (!quote) return { marketId, outcome: 'no_mark', applied: false };
    try {
      const result = await deps.postMark(marketId, formatAmount(quote.price));
      if (!result.accepted) return { marketId, outcome: 'refused', applied: false };
      return { marketId, outcome: 'posted', applied: result.applied };
    } catch (err) {
      if (!(err instanceof MatchingUnavailableError)) throw err;
      deps.onError?.('spot.trailing_mark', err);
      return { marketId, outcome: 'unreachable', applied: false };
    }
  }

  if (deps.config.enabled && marketIds.length > 0) {
    const intervalMs = publishedTrailingMarkInterval(deps.config.intervalMs);
    host.every('spot.trailing_mark', intervalMs, async () => {
      await tick();
    });
  }

  return { host, tick, stop: () => host.stopAll() };
}
