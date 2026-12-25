import { formatAmount } from '@intafaced/ledger-client';
import { createJobHost, noteJobIdle, wakeJob, type JobHost } from '../futures/job-host.js';
import type { SqlHistoryDatasets } from './history-datasets.js';
import { utcDayOf, type SqlVenueHistory, type VenueTapeLevel, type VenueTapePrint } from './venue-history.js';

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

export const HISTORY_BUILD_RECHECK_MS = 3_600_000;
const IDLE_BOOK_HEARTBEAT_MS = 30_000;
const IDLE_HISTORY_POLL_MS = 30_000;

interface SymbolBuildState {
  lastCheckedDay: string;
  lastCheckedAt: number;
  printsPublishedDay: string;
  booksPublishedDay: string;
  pendingPrintDay: string;
  pendingBookDay: string;
  dirty: boolean;
  bookRev: number;
}

function stateFor(states: Map<string, SymbolBuildState>, key: string): SymbolBuildState {
  let state = states.get(key);
  if (!state) {
    state = {
      lastCheckedDay: '',
      lastCheckedAt: 0,
      printsPublishedDay: '',
      booksPublishedDay: '',
      pendingPrintDay: '',
      pendingBookDay: '',
      dirty: false,
      bookRev: 0,
    };
    states.set(key, state);
  }
  return state;
}

function bookSignature(book: { readonly bids: readonly VenueTapeLevel[]; readonly asks: readonly VenueTapeLevel[] }): string {
  const b = book.bids.map((l) => `${formatAmount(l.price)}:${formatAmount(l.amount)}`).join(',');
  const a = book.asks.map((l) => `${formatAmount(l.price)}:${formatAmount(l.amount)}`).join(',');
  return `${b}|${a}`;
}

async function runVenueHistoryPass(
  deps: Pick<HistoryJobsDeps, 'venue' | 'history' | 'depthLevels' | 'now' | 'onError' | 'venuePrintsPerRead'>,
  opts: {
    readonly prints: boolean;
    readonly book: boolean;
    readonly build: boolean;
    readonly lastBooks?: Map<string, { sig: string; writtenAt: number }>;
    readonly buildStates?: Map<string, SymbolBuildState>;
  },
): Promise<{ built: number; kept: number; captured: number; bookChanged: boolean; bookBuildDue: boolean; anyDirty: boolean; at: Date }> {
  const venue = deps.venue;
  const at = deps.now ? deps.now() : new Date();
  if (!venue) return { built: 0, kept: 0, captured: 0, bookChanged: false, bookBuildDue: false, anyDirty: false, at };
  const { venueId, symbols } = await venue.source.listed();
  const today = utcDayOf(at);
  let built = 0;
  let kept = 0;
  let captured = 0;
  let bookChanged = false;
  let bookBuildDue = false;
  let anyDirty = false;
  for (const symbol of symbols) {
    const market = { venueId, symbol };
    const key = `${venueId}\u0000${symbol}`;
    const state = opts.buildStates ? stateFor(opts.buildStates, key) : null;
    let buildAttempted = false;
    try {
      if (opts.prints) {
        const prints = await venue.source.trades(symbol, deps.venuePrintsPerRead ?? 500);
        const rec = await venue.store.recordPrints(market, { prints, at });
        kept += rec.kept;
        if (state && rec.kept > 0) {
          const keptDays = rec.keptDays ?? [...new Set(prints.map((p) => utcDayOf(p.tradedAt)))];
          if (keptDays.length === 0) {
            state.pendingPrintDay = today;
            if (state.printsPublishedDay !== today) state.dirty = true;
          } else {
            for (const day of keptDays) {
              if (day !== today) {
                state.dirty = true;
              } else {
                state.pendingPrintDay = today;
                if (state.printsPublishedDay !== today) state.dirty = true;
              }
            }
          }
        }
      }
      if (opts.book && deps.history.bookIntervalMs !== null) {
        const book = await venue.source.book(symbol, deps.depthLevels ?? 20);
        const prev = opts.lastBooks?.get(key);
        const sig = opts.lastBooks ? bookSignature(book) : '';
        const changed = !prev || prev.sig !== sig;
        const stale = !prev || at.getTime() - prev.writtenAt >= IDLE_BOOK_HEARTBEAT_MS;
        if (!opts.lastBooks || changed || stale) {
          if (await venue.store.captureBook(market, { ...book, at })) {
            captured += 1;
            if (changed) bookChanged = true;
            opts.lastBooks?.set(key, { sig, writtenAt: at.getTime() });
            if (state) {
              const captureDay = utcDayOf(at);
              const currentDay = utcDayOf(deps.now ? deps.now() : new Date());
              const isPastDay = captureDay < currentDay || (state.lastCheckedDay !== '' && captureDay < state.lastCheckedDay);
              if (isPastDay || state.booksPublishedDay !== captureDay) {
                if (captureDay === currentDay) state.pendingBookDay = captureDay;
                state.dirty = true;
                state.bookRev += 1;
                bookBuildDue = true;
              }
            }
          }
        }
      }
      if (!opts.build) continue;
      if (state) {
        const shouldBuild = state.dirty || state.lastCheckedDay !== today || at.getTime() - state.lastCheckedAt >= HISTORY_BUILD_RECHECK_MS;
        if (!shouldBuild) continue;
      }
      buildAttempted = true;
      const startedBookRev = state?.bookRev ?? 0;
      const startedPendingPrintDay = state?.pendingPrintDay ?? '';
      const startedPendingBookDay = state?.pendingBookDay ?? '';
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
      if (state) {
        if (startedPendingPrintDay === today || due.tradeDays.includes(today) || due.candleDays.includes(today)) {
          state.printsPublishedDay = today;
        }
        if (state.pendingPrintDay === startedPendingPrintDay) state.pendingPrintDay = '';
        if ((startedPendingBookDay === today && state.bookRev === startedBookRev) || due.bookDays.includes(today)) {
          state.booksPublishedDay = today;
        }
        if (state.bookRev === startedBookRev) state.pendingBookDay = '';
        state.lastCheckedDay = today;
        state.lastCheckedAt = at.getTime();
        if (state.bookRev === startedBookRev) {
          state.dirty = false;
        } else {
          anyDirty = true;
        }
      }
    } catch (err) {
      if (state) {
        if (buildAttempted) state.dirty = true;
        if (state.dirty || state.lastCheckedDay !== today) anyDirty = true;
      }
      deps.onError?.(`spot.history.venue:${symbol}`, err);
    }
  }
  return { built, kept, captured, bookChanged, bookBuildDue, anyDirty, at };
}

export async function runVenueHistoryOnce(
  deps: Pick<HistoryJobsDeps, 'venue' | 'history' | 'depthLevels' | 'now' | 'onError' | 'venuePrintsPerRead'>,
  opts: { readonly prints: boolean; readonly book: boolean; readonly build: boolean },
): Promise<number> {
  return (await runVenueHistoryPass(deps, opts)).built;
}

export function startHistoryJobs(deps: HistoryJobsDeps): HistoryJobsHandle {
  const host = createJobHost({ onError: deps.onError });
  const lastBooks = new Map<string, { sig: string; writtenAt: number }>();
  const buildStates = new Map<string, SymbolBuildState>();
  if (deps.bookIntervalMs !== null) {
    host.every('spot.history.book_capture', deps.bookIntervalMs, async () => {
      const res = await runVenueHistoryPass(deps, { prints: false, book: true, build: false, lastBooks, buildStates });
      if (res.bookBuildDue) wakeJob('spot.history.datasets');
      if (!res.bookChanged) noteJobIdle(IDLE_HISTORY_POLL_MS);
    });
  }
  if (deps.buildIntervalMs !== null) {
    host.every('spot.history.datasets', deps.buildIntervalMs, async () => {
      const res = await runVenueHistoryPass(deps, { prints: true, book: false, build: true, buildStates });
      if (res.kept === 0 && res.built === 0 && !res.anyDirty) noteJobIdle(IDLE_HISTORY_POLL_MS);
    });
  }
  return { host, stop: () => host.stopAll() };
}
