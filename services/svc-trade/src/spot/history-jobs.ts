/**
 * Historical market data jobs (RC-cex-spot-05; J-cex-spot-15 #10):
 *   1. Book snapshot capture — captures order book depth into `trade.history_book_snapshots` every
 *      `TRADE_HISTORY_BOOK_INTERVAL_MS`. Blank interval = never scheduled, no book dataset built.
 *   2. Dataset materializer — builds gzipped NDJSON datasets (trades, candles, and book_snapshots when configured) for
 *      UTC days with real prints or snapshots, idempotently under `history:<symbol>:<kind>:<day>`.
 *   3. With the user-venue door on, the same for each spot market we list on the outside venue (`venue-history.ts`): each
 *      materializer tick reads the venue's public prints, each book tick its public book, and the files are built from
 *      what was kept, under `history:venue:<venueId>:<symbol>:<kind>:<day>`. This is how the launch desk, our own book
 *      off, publishes files.
 */
import { createJobHost, type JobHost } from '../futures/job-host.js';
import type { EngineDepth } from './matching-client.js';
import { MatchingNoBookError, MatchingUnavailableError } from './matching-client.js';
import type { SqlHistoryDatasets } from './history-datasets.js';
import type { Market } from './types.js';
import type { SqlVenueHistory, VenueTapeLevel, VenueTapePrint } from './venue-history.js';

/** The outside venue's public reads on the markets we list, through the user-venue door. */
export interface VenueHistorySource {
  /** The venue and the symbols of the spot markets we list on it now. */
  listed(): Promise<{ readonly venueId: string; readonly symbols: readonly string[] }>;
  /** The venue's newest public prints on `symbol`, newest first. */
  trades(symbol: string, limit: number): Promise<readonly VenueTapePrint[]>;
  /** The venue's public book on `symbol`. */
  book(symbol: string, depth: number): Promise<{ readonly bids: readonly VenueTapeLevel[]; readonly asks: readonly VenueTapeLevel[] }>;
}

export interface HistoryJobsDeps {
  readonly history: SqlHistoryDatasets;
  readonly markets: () => Promise<readonly Market[]>;
  readonly depth: (marketId: string, limit: number) => Promise<EngineDepth>;
  /** Owner-set book snapshot interval (ms). Null = disabled (refuses book_snapshots). */
  readonly bookIntervalMs: number | null;
  /** How often to materialize datasets (ms). Null = disabled. */
  readonly buildIntervalMs: number | null;
  readonly depthLevels?: number;
  readonly now?: () => Date;
  readonly onError?: (name: string, err: unknown) => void;
  /** The venue's tape and its kept copy; absent or null with the door off. */
  readonly venue?: { readonly source: VenueHistorySource; readonly store: SqlVenueHistory } | null;
  /** How many prints one read asks the venue for (it may answer fewer). */
  readonly venuePrintsPerRead?: number;
}

export interface HistoryJobsHandle {
  readonly host: JobHost;
  stop(): void;
}

async function runHistoryBookCaptureOnce(
  deps: Pick<HistoryJobsDeps, 'history' | 'markets' | 'depth' | 'depthLevels' | 'now'>,
): Promise<number> {
  if (deps.history.bookIntervalMs === null) return 0;
  const levels = deps.depthLevels ?? 20;
  const markets = await deps.markets();
  const capturedAt = deps.now ? deps.now() : new Date();
  let captured = 0;
  for (const market of markets) {
    if (market.kind !== 'spot' || market.paper) continue;
    try {
      const depth = await deps.depth(market.id, levels);
      if (depth.bids.length === 0 && depth.asks.length === 0) continue;
      await deps.history.captureBookSnapshot(market, depth, capturedAt);
      captured += 1;
    } catch (err) {
      if (err instanceof MatchingNoBookError || err instanceof MatchingUnavailableError) continue;
      throw err;
    }
  }
  return captured;
}

async function runHistoryBuildOnce(deps: Pick<HistoryJobsDeps, 'history' | 'markets'>): Promise<number> {
  const markets = await deps.markets();
  let built = 0;
  for (const market of markets) {
    if (market.kind !== 'spot' || market.paper) continue;
    const due =
      typeof deps.history.daysToBuildForMarket === 'function'
        ? await deps.history.daysToBuildForMarket(market.id, market.symbol)
        : await deps.history.activeDaysForMarket(market.id).then((d) => ({ ...d, candleDays: d.tradeDays }));
    for (const day of due.tradeDays) {
      if (await deps.history.buildTradesDataset(market, day)) built += 1;
    }
    for (const day of due.candleDays) {
      if (await deps.history.buildCandlesDataset(market, day)) built += 1;
    }
    if (deps.history.bookIntervalMs !== null) {
      for (const day of due.bookDays) {
        if (await deps.history.buildBookSnapshotsDataset(market, day)) built += 1;
      }
    }
  }
  return built;
}

/**
 * One read of each listed venue market: its newest prints kept, and (when `book`) its book captured; then each market's
 * files built for the days whose file is missing or whose closed window has newer rows. One market's failed read is
 * reported and skips that market only.
 */
export async function runVenueHistoryOnce(
  deps: Pick<HistoryJobsDeps, 'venue' | 'history' | 'depthLevels' | 'now' | 'onError' | 'venuePrintsPerRead'>,
  opts: { readonly prints: boolean; readonly book: boolean; readonly build: boolean },
): Promise<number> {
  const venue = deps.venue;
  if (!venue) return 0;
  const { venueId, symbols } = await venue.source.listed();
  const at = deps.now ? deps.now() : new Date();
  let built = 0;
  for (const symbol of symbols) {
    const market = { venueId, symbol };
    try {
      if (opts.prints)
        await venue.store.recordPrints(market, { prints: await venue.source.trades(symbol, deps.venuePrintsPerRead ?? 500), at });
      if (opts.book && deps.history.bookIntervalMs !== null)
        await venue.store.captureBook(market, { ...(await venue.source.book(symbol, deps.depthLevels ?? 20)), at });
      if (!opts.build) continue;
      const includeBooks = deps.history.bookIntervalMs !== null;
      const due =
        typeof venue.store.daysToBuild === 'function'
          ? await venue.store.daysToBuild(market, { includeBooks })
          : await venue.store.activeDays(market).then((d) => ({ ...d, candleDays: d.tradeDays }));
      for (const day of due.tradeDays) {
        if (await venue.store.buildTrades(market, day)) built += 1;
      }
      for (const day of due.candleDays) {
        if (await venue.store.buildCandles(market, day)) built += 1;
      }
      if (includeBooks) {
        for (const day of due.bookDays) if (await venue.store.buildBook(market, day)) built += 1;
      }
    } catch (err) {
      deps.onError?.(`spot.history.venue:${symbol}`, err);
    }
  }
  return built;
}

export function startHistoryJobs(deps: HistoryJobsDeps): HistoryJobsHandle {
  const host = createJobHost({ onError: deps.onError });
  if (deps.bookIntervalMs !== null) {
    host.every('spot.history.book_capture', deps.bookIntervalMs, async () => {
      await runHistoryBookCaptureOnce(deps);
      await runVenueHistoryOnce(deps, { prints: false, book: true, build: false });
    });
  }
  if (deps.buildIntervalMs !== null) {
    host.every('spot.history.datasets', deps.buildIntervalMs, async () => {
      // Ensure at least one snapshot exists before building book datasets on a fresh stack.
      if (deps.bookIntervalMs !== null) {
        await runHistoryBookCaptureOnce(deps);
      }
      await runHistoryBuildOnce(deps);
      await runVenueHistoryOnce(deps, { prints: true, book: false, build: true });
    });
  }
  return { host, stop: () => host.stopAll() };
}
