import { describe, expect, it, vi } from 'vitest';
import type { HistoryDatasetManifest } from '@intafaced/contracts/trade-history';
import { parseAmount } from '@intafaced/ledger-client';
import { partial } from '@intafaced/service-kit/testing';
import type { SqlHistoryDatasets } from './history-datasets.js';
import { HISTORY_BUILD_RECHECK_MS, startHistoryJobs, type VenueHistorySource } from './history-jobs.js';
import { utcDayOf, type SqlVenueHistory, type VenueMarket, type VenueTapeLevel, type VenueTapePrint } from './venue-history.js';

const a = parseAmount;
const VENUE_ID = 'intafaced-practice';

function fakeManifest(symbol: string, kind: 'trades' | 'candles' | 'book_snapshots', day: string): HistoryDatasetManifest {
  return {
    id: `id-${symbol}-${kind}-${day}`,
    key: `history:venue:${VENUE_ID}:${symbol}:${kind}:${day}`,
    symbol,
    kind,
    day,
    windowStart: `${day}T00:00:00.000Z`,
    windowEnd: `${day}T23:59:59.999Z`,
    schemaVersion: '1',
    format: 'ndjson',
    compression: 'gzip',
    rowCount: 1,
    byteLength: 32,
    sha256: '0'.repeat(64),
    firstSequence: 1,
    lastSequence: 1,
    completenessPct: '100.00',
    gaps: [],
    provenance: 'venue',
    generatedAt: `${day}T00:00:01.000Z`,
    supersededBy: null,
    corrections: [],
    downloadPath: `/api/v1/history/datasets/id-${symbol}-${kind}-${day}/download`,
  };
}

function makePrint(id: string, tradedAt: Date, price = '100000'): VenueTapePrint {
  return { tradeId: id, price: a(price), amount: a('0.1'), takerSide: 'buy', tradedAt };
}

function makeBook(bidPrice: string): { readonly bids: readonly VenueTapeLevel[]; readonly asks: readonly VenueTapeLevel[] } {
  return {
    bids: [{ price: a(bidPrice), amount: a('1') }],
    asks: [{ price: a(String(Number(bidPrice) + 1)), amount: a('1') }],
  };
}

function createHarness(opts: {
  readonly symbols?: readonly string[];
  readonly bookIntervalMs?: number | null;
  readonly buildIntervalMs?: number | null;
  readonly onCaptureBook?: (market: VenueMarket, at: Date) => void;
  readonly onDaysToBuild?: (market: VenueMarket) => Promise<void> | void;
  readonly onBuildCandles?: (market: VenueMarket, day: string) => void;
}) {
  const symbols = opts.symbols ?? ['BTC-USDC'];
  const printsBySymbol = new Map<string, VenueTapePrint[]>();
  const seenTradeIds = new Map<string, Set<string>>();
  const bookBySymbol = new Map<string, { readonly bids: readonly VenueTapeLevel[]; readonly asks: readonly VenueTapeLevel[] }>();
  const published = new Set<string>();
  const built: Array<{ symbol: string; kind: 'trades' | 'candles' | 'book_snapshots'; day: string }> = [];
  const daysToBuildCalls: string[] = [];
  const recordPrintsCalls: string[] = [];
  const captureBookCalls: string[] = [];
  const errors: Array<{ name: string; err: unknown }> = [];
  const printDaysBySymbol = new Map<string, Set<string>>();
  const bookDaysBySymbol = new Map<string, Set<string>>();
  const finalizedSeq = new Map<string, number>();
  const maxSeqByDay = new Map<string, number>();
  let seq = 0;

  for (const s of symbols) {
    printsBySymbol.set(s, []);
    seenTradeIds.set(s, new Set());
    bookBySymbol.set(s, makeBook('100000'));
    printDaysBySymbol.set(s, new Set());
    bookDaysBySymbol.set(s, new Set());
  }

  const source: VenueHistorySource = {
    listed: async () => ({ venueId: VENUE_ID, symbols }),
    trades: async (symbol) => [...(printsBySymbol.get(symbol) ?? [])],
    book: async (symbol) => bookBySymbol.get(symbol) ?? makeBook('100000'),
  };

  const store = partial<SqlVenueHistory>({
    recordPrints: async (market, read) => {
      recordPrintsCalls.push(market.symbol);
      const seen = seenTradeIds.get(market.symbol) ?? new Set<string>();
      seenTradeIds.set(market.symbol, seen);
      const keptDays = new Set<string>();
      let kept = 0;
      for (const p of read.prints) {
        if (seen.has(p.tradeId)) continue;
        seen.add(p.tradeId);
        kept += 1;
        const day = utcDayOf(p.tradedAt);
        keptDays.add(day);
        (printDaysBySymbol.get(market.symbol) ?? new Set()).add(day);
        seq += 1;
        maxSeqByDay.set(`${market.symbol}:prints:${day}`, seq);
      }
      return { kept, broken: false, keptDays: [...keptDays].sort() };
    },
    captureBook: async (market, book) => {
      captureBookCalls.push(market.symbol);
      opts.onCaptureBook?.(market, book.at);
      const day = utcDayOf(book.at);
      (bookDaysBySymbol.get(market.symbol) ?? new Set()).add(day);
      seq += 1;
      maxSeqByDay.set(`${market.symbol}:book:${day}`, seq);
      return true;
    },
    daysToBuild: async (market, callOpts) => {
      daysToBuildCalls.push(market.symbol);
      // Snapshot due days at query start (matching Postgres MVCC snapshot semantics)
      // before awaiting any test pause hook.
      const today = utcDayOf(new Date());
      const tradeDays: string[] = [];
      const candleDays: string[] = [];
      const bookDays: string[] = [];
      for (const day of [...(printDaysBySymbol.get(market.symbol) ?? [])].sort().reverse()) {
        const tKey = `${market.symbol}:trades:${day}`;
        const cKey = `${market.symbol}:candles:${day}`;
        const max = maxSeqByDay.get(`${market.symbol}:prints:${day}`) ?? 0;
        const closed = day < today;
        if (!published.has(tKey) || (closed && finalizedSeq.get(tKey) !== max)) tradeDays.push(day);
        if (!published.has(cKey) || (closed && finalizedSeq.get(cKey) !== max)) candleDays.push(day);
      }
      if (callOpts?.includeBooks !== false) {
        for (const day of [...(bookDaysBySymbol.get(market.symbol) ?? [])].sort().reverse()) {
          const bKey = `${market.symbol}:book_snapshots:${day}`;
          const max = maxSeqByDay.get(`${market.symbol}:book:${day}`) ?? 0;
          const closed = day < today;
          if (!published.has(bKey) || (closed && finalizedSeq.get(bKey) !== max)) bookDays.push(day);
        }
      }
      await opts.onDaysToBuild?.(market);
      return { tradeDays, candleDays, bookDays };
    },
    buildTrades: async (market, day) => {
      const k = `${market.symbol}:trades:${day}`;
      published.add(k);
      finalizedSeq.set(k, maxSeqByDay.get(`${market.symbol}:prints:${day}`) ?? 0);
      built.push({ symbol: market.symbol, kind: 'trades', day });
      return fakeManifest(market.symbol, 'trades', day);
    },
    buildCandles: async (market, day) => {
      opts.onBuildCandles?.(market, day);
      const k = `${market.symbol}:candles:${day}`;
      published.add(k);
      finalizedSeq.set(k, maxSeqByDay.get(`${market.symbol}:prints:${day}`) ?? 0);
      built.push({ symbol: market.symbol, kind: 'candles', day });
      return fakeManifest(market.symbol, 'candles', day);
    },
    buildBook: async (market, day) => {
      const k = `${market.symbol}:book_snapshots:${day}`;
      published.add(k);
      finalizedSeq.set(k, maxSeqByDay.get(`${market.symbol}:book:${day}`) ?? 0);
      built.push({ symbol: market.symbol, kind: 'book_snapshots', day });
      return fakeManifest(market.symbol, 'book_snapshots', day);
    },
  });

  const history = partial<SqlHistoryDatasets>({
    bookIntervalMs: opts.bookIntervalMs === undefined ? 5_000 : opts.bookIntervalMs,
  });

  const jobs = startHistoryJobs({
    history,
    venue: { source, store },
    bookIntervalMs: opts.bookIntervalMs === undefined ? 5_000 : opts.bookIntervalMs,
    buildIntervalMs: opts.buildIntervalMs === undefined ? 2_000 : opts.buildIntervalMs,
    onError: (name, err) => errors.push({ name, err }),
  });

  return {
    jobs,
    printsBySymbol,
    bookBySymbol,
    built,
    daysToBuildCalls,
    recordPrintsCalls,
    captureBookCalls,
    errors,
  };
}

describe('startHistoryJobs scheduling and build triggers', () => {
  // Catches: live today prints and changing book snapshots continuously triggering daysToBuild()
  // across every symbol once today's first dataset has already been published, while keeping
  // print collection running at full cadence.
  it('builds today on boot/first data and skips daysToBuild on subsequent live prints and book captures', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-25T10:00:00.000Z'));
      const h = createHarness({ symbols: ['BTC-USDC'], bookIntervalMs: 5_000, buildIntervalMs: 2_000 });
      try {
        h.printsBySymbol.set('BTC-USDC', [makePrint('p1', new Date('2026-12-25T10:00:01.000Z'))]);

        // Boot tick: records p1 and builds today's trades + candles datasets once.
        await vi.advanceTimersByTimeAsync(2_000);
        expect(h.daysToBuildCalls).toEqual(['BTC-USDC']);
        expect(h.built).toEqual([
          { symbol: 'BTC-USDC', kind: 'trades', day: '2026-12-25' },
          { symbol: 'BTC-USDC', kind: 'candles', day: '2026-12-25' },
        ]);

        // Live prints for today keep being collected, but do NOT trigger daysToBuild().
        h.printsBySymbol.set('BTC-USDC', [
          makePrint('p1', new Date('2026-12-25T10:00:01.000Z')),
          makePrint('p2', new Date('2026-12-25T10:00:03.000Z')),
        ]);
        await vi.advanceTimersByTimeAsync(2_000);
        expect(h.recordPrintsCalls).toHaveLength(2);
        expect(h.daysToBuildCalls).toHaveLength(1);

        // First book capture of today marks dirty and publishes today's first book dataset once.
        await vi.advanceTimersByTimeAsync(1_000); // t=5s: book_capture runs
        await vi.advanceTimersByTimeAsync(1_000); // t=6s: datasets builds book_snapshots
        expect(h.captureBookCalls).toHaveLength(1);
        expect(h.daysToBuildCalls).toHaveLength(2);
        expect(h.built).toContainEqual({ symbol: 'BTC-USDC', kind: 'book_snapshots', day: '2026-12-25' });

        // Subsequent live prints and changing live books for today do NOT call daysToBuild() again.
        for (let i = 3; i <= 8; i += 1) {
          h.printsBySymbol.set('BTC-USDC', [makePrint(`p${i}`, new Date(`2026-12-25T10:00:${String(i * 2).padStart(2, '0')}.000Z`))]);
          h.bookBySymbol.set('BTC-USDC', makeBook(String(100_000 + i * 10)));
          await vi.advanceTimersByTimeAsync(2_500);
        }
        expect(h.recordPrintsCalls.length).toBeGreaterThanOrEqual(8);
        expect(h.captureBookCalls.length).toBeGreaterThanOrEqual(3);
        expect(h.daysToBuildCalls).toHaveLength(2);
        expect(h.errors).toEqual([]);
      } finally {
        h.jobs.stop();
      }
    } finally {
      vi.useRealTimers();
    }
  });

  // Catches: a symbol with zero prints at boot failing to publish today's first dataset promptly
  // when its first print arrives later the same day.
  it('publishes today when the first print arrives after an empty boot', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-25T10:00:00.000Z'));
      const h = createHarness({ symbols: ['SOL-USDC'], bookIntervalMs: null, buildIntervalMs: 2_000 });
      try {
        await vi.advanceTimersByTimeAsync(2_000);
        expect(h.daysToBuildCalls).toEqual(['SOL-USDC']);
        expect(h.built).toEqual([]);

        // First print of the day arrives later: triggers one build, then silences further today prints.
        h.printsBySymbol.set('SOL-USDC', [makePrint('sol-1', new Date('2026-12-25T10:00:05.000Z'))]);
        await vi.advanceTimersByTimeAsync(2_000);
        expect(h.daysToBuildCalls).toHaveLength(2);
        expect(h.built).toEqual([
          { symbol: 'SOL-USDC', kind: 'trades', day: '2026-12-25' },
          { symbol: 'SOL-USDC', kind: 'candles', day: '2026-12-25' },
        ]);

        h.printsBySymbol.set('SOL-USDC', [
          makePrint('sol-1', new Date('2026-12-25T10:00:05.000Z')),
          makePrint('sol-2', new Date('2026-12-25T10:00:07.000Z')),
        ]);
        await vi.advanceTimersByTimeAsync(2_000);
        expect(h.daysToBuildCalls).toHaveLength(2);
      } finally {
        h.jobs.stop();
      }
    } finally {
      vi.useRealTimers();
    }
  });

  // Catches: a late print belonging to a past UTC day being ignored, or previously seen past-day
  // prints in the venue's sliding trade window falsely triggering rebuilds on every tick.
  it('triggers daysToBuild on a newly kept past-day print, but ignores already-seen past-day prints in the sliding window', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-25T10:00:00.000Z'));
      const h = createHarness({ symbols: ['BTC-USDC'], bookIntervalMs: null, buildIntervalMs: 2_000 });
      try {
        const oldPrint = makePrint('y1', new Date('2026-12-24T23:59:50.000Z'));
        const todayPrint1 = makePrint('t1', new Date('2026-12-25T10:00:01.000Z'));
        h.printsBySymbol.set('BTC-USDC', [oldPrint, todayPrint1]);

        // Boot builds both 2026-12-24 and 2026-12-25.
        await vi.advanceTimersByTimeAsync(2_000);
        expect(h.daysToBuildCalls).toHaveLength(1);

        // Next tick still carries already-seen y1 in the sliding window plus fresh today print t2 -> NO daysToBuild().
        h.printsBySymbol.set('BTC-USDC', [oldPrint, todayPrint1, makePrint('t2', new Date('2026-12-25T10:00:03.000Z'))]);
        await vi.advanceTimersByTimeAsync(2_000);
        expect(h.daysToBuildCalls).toHaveLength(1);

        // A genuinely new late print for yesterday arrives -> MUST trigger daysToBuild() and rebuild 2026-12-24.
        h.printsBySymbol.set('BTC-USDC', [
          oldPrint,
          makePrint('y-late', new Date('2026-12-24T23:59:58.000Z')),
          todayPrint1,
          makePrint('t2', new Date('2026-12-25T10:00:03.000Z')),
        ]);
        await vi.advanceTimersByTimeAsync(2_000);
        expect(h.daysToBuildCalls).toHaveLength(2);
        expect(h.built.filter((b) => b.day === '2026-12-24')).toHaveLength(4);
      } finally {
        h.jobs.stop();
      }
    } finally {
      vi.useRealTimers();
    }
  });

  // Catches: UTC day rollover failing to finalize yesterday's closed datasets when live prints
  // arrived after yesterday's initial publication and no new-day prints have arrived yet.
  it('triggers midnight finalization on UTC day rollover and publishes the new day once its first print arrives', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-25T23:59:50.000Z'));
      const h = createHarness({ symbols: ['BTC-USDC'], bookIntervalMs: null, buildIntervalMs: 2_000 });
      try {
        h.printsBySymbol.set('BTC-USDC', [makePrint('p1', new Date('2026-12-25T23:59:51.000Z'))]);
        await vi.advanceTimersByTimeAsync(2_000); // 23:59:52Z: boot builds initial 12-25 datasets
        expect(h.daysToBuildCalls).toHaveLength(1);
        expect(h.built.filter((b) => b.day === '2026-12-25')).toHaveLength(2);

        // Another 12-25 print arrives before midnight -> recorded, does NOT re-run daysToBuild().
        h.printsBySymbol.set('BTC-USDC', [
          makePrint('p1', new Date('2026-12-25T23:59:51.000Z')),
          makePrint('p2', new Date('2026-12-25T23:59:53.000Z')),
        ]);
        await vi.advanceTimersByTimeAsync(2_000); // 23:59:54Z
        expect(h.daysToBuildCalls).toHaveLength(1);

        // Roll across UTC midnight with NO 12-26 prints yet -> finalizes closed 12-25 datasets.
        vi.setSystemTime(new Date('2026-12-25T23:59:59.000Z'));
        await vi.advanceTimersByTimeAsync(2_000); // 2026-12-26T00:00:01Z
        expect(h.daysToBuildCalls).toHaveLength(2);
        expect(h.built.filter((b) => b.day === '2026-12-25')).toHaveLength(4);

        // First 12-26 print arrives -> publishes 12-26 once, then stays silent for further 12-26 prints.
        h.printsBySymbol.set('BTC-USDC', [
          makePrint('p2', new Date('2026-12-25T23:59:53.000Z')),
          makePrint('p3', new Date('2026-12-26T00:00:02.000Z')),
        ]);
        await vi.advanceTimersByTimeAsync(2_000); // 00:00:03Z
        expect(h.daysToBuildCalls).toHaveLength(3);
        expect(h.built.filter((b) => b.day === '2026-12-26')).toHaveLength(2);

        h.printsBySymbol.set('BTC-USDC', [
          makePrint('p3', new Date('2026-12-26T00:00:02.000Z')),
          makePrint('p4', new Date('2026-12-26T00:00:04.000Z')),
        ]);
        await vi.advanceTimersByTimeAsync(2_000); // 00:00:05Z
        expect(h.daysToBuildCalls).toHaveLength(3);
      } finally {
        h.jobs.stop();
      }
    } finally {
      vi.useRealTimers();
    }
  });

  // Catches: a book snapshot started at 23:59:59Z whose write finishes after 00:00:00Z failing to
  // mark dirty and wake datasets to finalize the closed UTC day.
  it('wakes datasets when a book capture crosses UTC midnight', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-25T23:59:49.900Z'));
      let crossMidnightOnNextCapture = false;
      const h = createHarness({
        symbols: ['BTC-USDC'],
        bookIntervalMs: 5_000,
        buildIntervalMs: 3_000,
        onCaptureBook: () => {
          if (crossMidnightOnNextCapture) {
            crossMidnightOnNextCapture = false;
            vi.setSystemTime(new Date('2026-12-26T00:00:00.200Z'));
          }
        },
      });
      try {
        await vi.advanceTimersByTimeAsync(3_000); // t=3s (23:59:52.9Z): boot datasets tick
        await vi.advanceTimersByTimeAsync(2_000); // t=5s (23:59:54.9Z): first 12-25 book captured
        await vi.advanceTimersByTimeAsync(1_000); // t=6s (23:59:55.9Z): datasets builds book_snapshots:12-25
        expect(h.daysToBuildCalls).toHaveLength(2);
        expect(h.built).toEqual([{ symbol: 'BTC-USDC', kind: 'book_snapshots', day: '2026-12-25' }]);

        await vi.advanceTimersByTimeAsync(3_000); // t=9s (23:59:58.9Z): datasets idles (idleUntil=00:00:00.4Z)
        expect(h.daysToBuildCalls).toHaveLength(2);

        // t=10s (23:59:59.9Z): book_capture starts on 12-25 and completes at 00:00:00.2Z on 12-26.
        h.bookBySymbol.set('BTC-USDC', makeBook('101500'));
        crossMidnightOnNextCapture = true;
        await vi.advanceTimersByTimeAsync(1_000);
        await vi.advanceTimersByTimeAsync(0);
        expect(h.daysToBuildCalls).toHaveLength(3);
        expect(h.built.filter((b) => b.kind === 'book_snapshots' && b.day === '2026-12-25')).toHaveLength(2);
      } finally {
        h.jobs.stop();
      }
    } finally {
      vi.useRealTimers();
    }
  });

  // Catches: a transient build error clearing a symbol's dirty/due flag so a failed dataset build
  // is dropped until the hourly sweep, or re-scanning healthy sibling symbols on retry.
  it('retains due state for a failing symbol and retries only that symbol on the next tick', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-25T10:00:00.000Z'));
      let failEthCandles = true;
      const h = createHarness({
        symbols: ['BTC-USDC', 'ETH-USDC'],
        bookIntervalMs: null,
        buildIntervalMs: 2_000,
        onBuildCandles: (market) => {
          if (market.symbol === 'ETH-USDC' && failEthCandles) {
            failEthCandles = false;
            throw new Error('simulated transient DB timeout');
          }
        },
      });
      try {
        h.printsBySymbol.set('BTC-USDC', [makePrint('btc-1', new Date('2026-12-25T10:00:01.000Z'))]);
        h.printsBySymbol.set('ETH-USDC', [makePrint('eth-1', new Date('2026-12-25T10:00:01.000Z'))]);

        // Tick 1: BTC succeeds; ETH builds trades then throws in buildCandles.
        await vi.advanceTimersByTimeAsync(2_000);
        expect(h.daysToBuildCalls).toEqual(['BTC-USDC', 'ETH-USDC']);
        expect(h.errors).toHaveLength(1);
        expect(h.errors[0]?.name).toBe('spot.history.venue:ETH-USDC');

        // Tick 2 (no new prints): BTC must NOT re-scan; ETH MUST retry and finish candles.
        await vi.advanceTimersByTimeAsync(2_000);
        expect(h.daysToBuildCalls).toEqual(['BTC-USDC', 'ETH-USDC', 'ETH-USDC']);
        expect(h.built).toContainEqual({ symbol: 'ETH-USDC', kind: 'candles', day: '2026-12-25' });

        // Tick 3: both symbols are now clean -> neither scans.
        await vi.advanceTimersByTimeAsync(2_000);
        expect(h.daysToBuildCalls).toEqual(['BTC-USDC', 'ETH-USDC', 'ETH-USDC']);
      } finally {
        h.jobs.stop();
      }
    } finally {
      vi.useRealTimers();
    }
  });

  // Catches: the hourly safety sweep stopping permanently so a missed midnight-race snapshot or
  // external write is never reconciled.
  it('runs a periodic hourly safety recheck after HISTORY_BUILD_RECHECK_MS', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-25T10:00:00.000Z'));
      const h = createHarness({ symbols: ['BTC-USDC'], bookIntervalMs: null, buildIntervalMs: 2_000 });
      try {
        h.printsBySymbol.set('BTC-USDC', [makePrint('p1', new Date('2026-12-25T10:00:01.000Z'))]);
        await vi.advanceTimersByTimeAsync(2_000);
        expect(h.daysToBuildCalls).toHaveLength(1);

        // 59 minutes later: still within the hourly window -> no recheck even with a live print.
        vi.setSystemTime(new Date(Date.parse('2026-12-25T10:00:02.000Z') + HISTORY_BUILD_RECHECK_MS - 60_000));
        h.printsBySymbol.set('BTC-USDC', [makePrint('p2', new Date('2026-12-25T10:59:00.000Z'))]);
        await vi.advanceTimersByTimeAsync(2_000);
        expect(h.recordPrintsCalls).toHaveLength(2);
        expect(h.daysToBuildCalls).toHaveLength(1);

        // Past 1 hour: safety recheck runs once, then stays silent on the next active tick.
        vi.setSystemTime(new Date(Date.parse('2026-12-25T10:00:02.000Z') + HISTORY_BUILD_RECHECK_MS + 1_000));
        await vi.advanceTimersByTimeAsync(2_000);
        expect(h.daysToBuildCalls).toHaveLength(2);

        h.printsBySymbol.set('BTC-USDC', [makePrint('p3', new Date('2026-12-25T11:00:06.000Z'))]);
        await vi.advanceTimersByTimeAsync(2_000);
        expect(h.recordPrintsCalls).toHaveLength(4);
        expect(h.daysToBuildCalls).toHaveLength(2);
      } finally {
        h.jobs.stop();
      }
    } finally {
      vi.useRealTimers();
    }
  });

  // Catches: a book snapshot captured concurrently while daysToBuild() is in flight having its
  // dirty flag cleared when the older daysToBuild() pass finishes.
  it('preserves dirty state if a book snapshot arrives while daysToBuild is in flight', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-25T10:00:00.000Z'));
      let releaseFirstBuild: () => void = () => undefined;
      const firstBuildGate = new Promise<void>((resolve) => {
        releaseFirstBuild = resolve;
      });
      let firstCall = true;
      const h = createHarness({
        symbols: ['BTC-USDC'],
        bookIntervalMs: 5_000,
        buildIntervalMs: 2_000,
        onDaysToBuild: async () => {
          if (firstCall) {
            firstCall = false;
            await firstBuildGate;
          }
        },
      });
      try {
        h.printsBySymbol.set('BTC-USDC', [makePrint('p1', new Date('2026-12-25T10:00:01.000Z'))]);

        // t=2s: boot datasets tick starts and pauses inside daysToBuild() with bookDays = [].
        await vi.advanceTimersByTimeAsync(2_000);
        expect(h.daysToBuildCalls).toHaveLength(1);

        // t=5s: book_capture runs WHILE daysToBuild() is still in flight, capturing today's first book.
        await vi.advanceTimersByTimeAsync(3_000);
        expect(h.captureBookCalls).toHaveLength(1);

        // Unblock the in-flight boot build: it must NOT clear dirty because bookRev advanced.
        releaseFirstBuild();
        await vi.advanceTimersByTimeAsync(0);
        expect(h.built.filter((b) => b.kind === 'book_snapshots')).toHaveLength(0);

        await vi.advanceTimersByTimeAsync(2_000); // t=6s tick runs daysToBuild() again and builds book_snapshots
        expect(h.daysToBuildCalls).toHaveLength(2);
        expect(h.built).toContainEqual({ symbol: 'BTC-USDC', kind: 'book_snapshots', day: '2026-12-25' });
      } finally {
        releaseFirstBuild();
        h.jobs.stop();
      }
    } finally {
      vi.useRealTimers();
    }
  });
});
