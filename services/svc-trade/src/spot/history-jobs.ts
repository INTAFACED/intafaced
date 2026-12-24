import { createJobHost, type JobHost } from '../futures/job-host.js';
import type { SqlHistoryDatasets } from './history-datasets.js';
import type { SqlVenueHistory, VenueTapeLevel, VenueTapePrint } from './venue-history.js';

export interface VenueHistorySource {
  listed(): Promise<{ readonly venueId: string; readonly symbols: readonly string[] }>;
  trades(symbol: string, limit: number): Promise<readonly VenueTapePrint[]>;
  book(symbol: string, depth: number): Promise<{ readonly bids: readonly VenueTapeLevel[]; readonly asks: readonly VenueTapeLevel[] }>;
}

export interface HistoryJobsDeps {
  readonly history: SqlHistoryDatasets;
  readonly bookIntervalMs: number | null;
  readonly buildIntervalMs: number | null;
  readonly depthLevels?: number;
  readonly now?: () => Date;
  readonly onError?: (name: string, err: unknown) => void;
  readonly venue?: { readonly source: VenueHistorySource; readonly store: SqlVenueHistory } | null;
  readonly venuePrintsPerRead?: number;
}

export interface HistoryJobsHandle {
  readonly host: JobHost;
  stop(): void;
}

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
      await runVenueHistoryOnce(deps, { prints: false, book: true, build: false });
    });
  }
  if (deps.buildIntervalMs !== null) {
    host.every('spot.history.datasets', deps.buildIntervalMs, async () => {
      await runVenueHistoryOnce(deps, { prints: true, book: false, build: true });
    });
  }
  return { host, stop: () => host.stopAll() };
}
