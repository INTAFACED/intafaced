import { createJobHost, noteJobIdle, type JobHost } from '../futures/job-host.js';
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

const IDLE_BUILD_RECHECK_MS = 60_000;

async function runVenueHistoryPass(
  deps: Pick<HistoryJobsDeps, 'venue' | 'history' | 'depthLevels' | 'now' | 'onError' | 'venuePrintsPerRead'>,
  opts: { readonly prints: boolean; readonly book: boolean; readonly build: boolean; readonly skipIdleBuild?: boolean },
): Promise<{ built: number; kept: number; captured: number; at: Date }> {
  const venue = deps.venue;
  const at = deps.now ? deps.now() : new Date();
  if (!venue) return { built: 0, kept: 0, captured: 0, at };
  const { venueId, symbols } = await venue.source.listed();
  let built = 0;
  let kept = 0;
  let captured = 0;
  for (const symbol of symbols) {
    const market = { venueId, symbol };
    try {
      let marketKept = 0;
      if (opts.prints) {
        const rec = await venue.store.recordPrints(market, {
          prints: await venue.source.trades(symbol, deps.venuePrintsPerRead ?? 500),
          at,
        });
        marketKept = rec.kept;
        kept += marketKept;
      }
      if (opts.book && deps.history.bookIntervalMs !== null) {
        if (await venue.store.captureBook(market, { ...(await venue.source.book(symbol, deps.depthLevels ?? 20)), at })) captured += 1;
      }
      if (!opts.build || (opts.skipIdleBuild && marketKept === 0)) continue;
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
  return { built, kept, captured, at };
}

export async function runVenueHistoryOnce(
  deps: Pick<HistoryJobsDeps, 'venue' | 'history' | 'depthLevels' | 'now' | 'onError' | 'venuePrintsPerRead'>,
  opts: { readonly prints: boolean; readonly book: boolean; readonly build: boolean },
): Promise<number> {
  return (await runVenueHistoryPass(deps, opts)).built;
}

export function startHistoryJobs(deps: HistoryJobsDeps): HistoryJobsHandle {
  const host = createJobHost({ onError: deps.onError });
  let buildDirty = true;
  let lastBuildDay = '';
  let lastBuildCheckAt = 0;
  if (deps.bookIntervalMs !== null) {
    host.every('spot.history.book_capture', deps.bookIntervalMs, async () => {
      const res = await runVenueHistoryPass(deps, { prints: false, book: true, build: false });
      if (res.captured > 0) buildDirty = true;
    });
  }
  if (deps.buildIntervalMs !== null) {
    host.every('spot.history.datasets', deps.buildIntervalMs, async () => {
      const at = deps.now ? deps.now() : new Date();
      const day = at.toISOString().slice(0, 10);
      const dueRecheck = buildDirty || day !== lastBuildDay || at.getTime() - lastBuildCheckAt >= IDLE_BUILD_RECHECK_MS;
      const res = await runVenueHistoryPass(deps, { prints: true, book: false, build: true, skipIdleBuild: !dueRecheck });
      if (dueRecheck || res.kept > 0) {
        buildDirty = res.built > 0;
        lastBuildDay = day;
        lastBuildCheckAt = res.at.getTime();
      }
      if (res.kept === 0 && res.built === 0) noteJobIdle(15_000);
    });
  }
  return { host, stop: () => host.stopAll() };
}
