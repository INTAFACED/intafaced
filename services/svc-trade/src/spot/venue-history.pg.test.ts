/**
 * J-cex-spot-15 #10 on the launch desk (real PostgreSQL): the venue's public prints and book on a market we list, kept
 * as read, and the files built from them.
 *   - each print is kept once, numbered in reading order; a read that shares none with what was kept names a gap
 *     between the two kept prints either side, and the day's completeness counts it
 *   - the trades, candles and book files hold exactly what was kept, their sha256 is of their bytes, and a rebuild of
 *     an open window keeps the file first published
 *   - an empty book is not captured; a venue file is never corrected; our own book's files stay apart
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { HISTORY_VENUE_PROVENANCE } from '@intafaced/contracts/trade-history';
import { parseAmount } from '@intafaced/ledger-client';
import { SqlHistoryDatasets } from './history-datasets.js';
import { runVenueHistoryOnce } from './history-jobs.js';
import { TradeError } from './types.js';
import { SqlVenueHistory, utcDayOf, type VenueTapePrint } from './venue-history.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((file) => file.endsWith('.sql') && !file.endsWith('.down.sql'))
  .sort()
  .map((file) => readFileSync(join(drizzle, file), 'utf8'));

function testDatabaseUrl(): string {
  const raw = process.env.TEST_DATABASE_URL?.trim();
  if (!raw) throw new Error('TEST_DATABASE_URL is required (runs/test-db.env). This suite does not start Docker.');
  const url = new URL(raw);
  if (url.pathname === '/test') url.pathname = '/intafaced_test';
  return url.toString();
}

const VENUE = 'test-venue';
const SYMBOL = 'HST-USDC';
const MARKET = { venueId: VENUE, symbol: SYMBOL };
const DAY = '2026-11-24';
const at = (hms: string) => new Date(`${DAY}T${hms}.000Z`);
const print = (tradeId: string, hms: string, price: string, qty = '1', side: 'buy' | 'sell' | null = 'buy'): VenueTapePrint => ({
  tradeId,
  price: parseAmount(price),
  amount: parseAmount(qty),
  takerSide: side,
  tradedAt: at(hms),
});
const rowsOf = (bytes: Buffer) =>
  gunzipSync(bytes)
    .toString('utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));

describe('SqlVenueHistory (real PostgreSQL, J-cex-spot-15 #10)', () => {
  let db: TestDatabase;
  let files: SqlHistoryDatasets;
  let tape: SqlVenueHistory;

  beforeAll(async () => {
    db = await createTestDatabase({ service: 'trade', url: testDatabaseUrl(), migrations });
  }, 180_000);

  afterAll(async () => {
    if (db) await db.drop();
  });

  beforeEach(async () => {
    await db.sql`TRUNCATE trade.history_corrections, trade.history_datasets, trade.history_venue_prints, trade.history_venue_reads, trade.history_venue_gaps, trade.history_venue_book_snapshots RESTART IDENTITY CASCADE`;
    files = new SqlHistoryDatasets(db.sql, { bookIntervalMs: 2000, source: 'venue' });
    tape = new SqlVenueHistory(db.sql, files);
  });

  it('keeps each print once in reading order, names a gap where a read shared none, and builds files of exactly what was kept', async () => {
    // Read 1, newest first as the venue answers: two prints.
    expect(
      await tape.recordPrints(MARKET, {
        prints: [print('t2', '00:01:30', '43', '0.5', 'sell'), print('t1', '00:01:10', '42')],
        at: at('00:01:31'),
      }),
    ).toEqual({
      kept: 2,
      broken: false,
    });
    // Read 2 overlaps (t2 again): one new print, nothing missed.
    expect(
      await tape.recordPrints(MARKET, {
        prints: [print('t3', '00:02:05', '44'), print('t2', '00:01:30', '43', '0.5', 'sell')],
        at: at('00:02:06'),
      }),
    ).toEqual({
      kept: 1,
      broken: false,
    });
    // Read 3 shares nothing with what was kept: prints may be missing before t5.
    expect(
      await tape.recordPrints(MARKET, {
        prints: [print('t5', '00:03:20', '41', '2', null), print('t4', '00:03:10', '40')],
        at: at('00:03:21'),
      }),
    ).toEqual({
      kept: 2,
      broken: true,
    });
    // Read 4 returns only kept prints: nothing kept, no read counted.
    expect(await tape.recordPrints(MARKET, { prints: [print('t5', '00:03:20', '41', '2', null)], at: at('00:03:30') })).toEqual({
      kept: 0,
      broken: false,
    });

    const trades = await tape.buildTrades(MARKET, DAY);
    expect(trades).toMatchObject({
      key: `history:venue:${VENUE}:${SYMBOL}:trades:${DAY}`,
      symbol: SYMBOL,
      kind: 'trades',
      rowCount: 5,
      firstSequence: 1,
      lastSequence: 5,
      // Three reads kept prints; one of them shared none with what was kept.
      completenessPct: '66.67',
      gaps: [{ fromSequence: 3, toSequence: 4 }],
      provenance: HISTORY_VENUE_PROVENANCE,
    });
    const download = await files.downloadDataset(trades!.id);
    expect(createHash('sha256').update(download!.payloadGzip).digest('hex')).toBe(trades!.sha256);
    const rows = rowsOf(download!.payloadGzip);
    expect(rows.map((r) => [r.id, r.sequence, r.side, r.price, r.qty, r.quoteAmount])).toEqual([
      ['t1', 1, 'buy', '42', '1', '42'],
      ['t2', 2, 'sell', '43', '0.5', '21.5'],
      ['t3', 3, 'buy', '44', '1', '44'],
      ['t4', 4, 'buy', '40', '1', '40'],
      ['t5', 5, null, '41', '2', '82'],
    ]);
    for (const row of rows) for (const field of ['userId', 'orderId', 'accountId']) expect(row).not.toHaveProperty(field);

    const candles = await tape.buildCandles(MARKET, DAY);
    const bars = rowsOf((await files.downloadDataset(candles!.id))!.payloadGzip);
    expect(bars.map((b) => [b.openTime, b.open, b.high, b.low, b.close, b.volume])).toEqual([
      [`${DAY}T00:01:00.000Z`, '42', '43', '42', '43', '1.5'],
      [`${DAY}T00:02:00.000Z`, '44', '44', '44', '44', '1'],
      [`${DAY}T00:03:00.000Z`, '40', '41', '40', '41', '3'],
    ]);
    expect(await files.listDatasets({ symbol: SYMBOL })).toHaveLength(2);
    // A venue file is the venue's record as read: there is nothing of ours to correct it against.
    // The file exists, so the refusal names why it is refused, not a missing file.
    const refused: unknown = await files
      .recordCorrection({
        datasetId: trades!.id,
        sequenceFrom: 1,
        sequenceTo: 1,
        reason: 'TEST',
        correctionTag: 'x',
        rows: [],
        sequences: [],
      })
      .then(
        () => null,
        (error: unknown) => error,
      );
    expect(refused).toBeInstanceOf(TradeError);
    expect((refused as TradeError).code).toBe('trade.history_venue_file_not_corrected');
    expect((refused as TradeError).message).toMatch(/not corrected/);
  });

  it('two readers at once keep each print once', async () => {
    const read = [print('p2', '00:05:02', '42'), print('p1', '00:05:01', '42')];
    const results = await Promise.all([1, 2, 3].map(() => tape.recordPrints(MARKET, { prints: read, at: at('00:05:03') })));
    expect(results.reduce((n, r) => n + r.kept, 0)).toBe(2);
    const [count] = await db.sql`SELECT count(*)::int AS n FROM trade.history_venue_prints`;
    expect(count!.n).toBe(2);
    const [reads] = await db.sql`SELECT reads, unbroken FROM trade.history_venue_reads`;
    expect(reads).toMatchObject({ reads: 1, unbroken: 1 });
  });

  it('captures the book, never an empty one, and builds the book file of its captures', async () => {
    const level = (price: string, amount: string) => ({ price: parseAmount(price), amount: parseAmount(amount) });
    expect(await tape.captureBook(MARKET, { bids: [], asks: [], at: at('00:06:00') })).toBe(false);
    expect(await tape.captureBook(MARKET, { bids: [level('40', '0.5')], asks: [level('42', '1')], at: at('00:06:02') })).toBe(true);
    expect(await tape.captureBook(MARKET, { bids: [level('40', '0.5')], asks: [], at: at('00:06:04') })).toBe(true);
    expect(await tape.activeDays(MARKET)).toEqual({ tradeDays: [], bookDays: [DAY] });
    const book = await tape.buildBook(MARKET, DAY);
    expect(book).toMatchObject({
      kind: 'book_snapshots',
      rowCount: 2,
      firstSequence: 1,
      lastSequence: 2,
      provenance: HISTORY_VENUE_PROVENANCE,
    });
    const rows = rowsOf((await files.downloadDataset(book!.id))!.payloadGzip);
    expect(rows.map((r) => [r.sequence, r.capturedAt, r.bids, r.asks])).toEqual([
      [1, `${DAY}T00:06:02.000Z`, [['40', '0.5']], [['42', '1']]],
      [2, `${DAY}T00:06:04.000Z`, [['40', '0.5']], []],
    ]);
    // A day with no prints has no trades or candles file.
    expect(await tape.buildTrades(MARKET, DAY)).toBeNull();
    expect(await tape.buildCandles(MARKET, DAY)).toBeNull();
  });

  it('a rebuild while the window is open keeps the file first published', async () => {
    const now = new Date();
    const today = utcDayOf(now);
    await tape.recordPrints(MARKET, { prints: [{ ...print('o1', '00:00:00', '42'), tradedAt: now }], at: now });
    const first = await tape.buildTrades(MARKET, today);
    await tape.recordPrints(MARKET, {
      prints: [
        { ...print('o2', '00:00:00', '43'), tradedAt: new Date(now.getTime() + 1) },
        { ...print('o1', '00:00:00', '42'), tradedAt: now },
      ],
      at: now,
    });
    const again = await tape.buildTrades(MARKET, today);
    expect(again).toMatchObject({ id: first!.id, sha256: first!.sha256, rowCount: 1 });
  });

  it('runVenueHistoryOnce skips already-built open and closed days, and rebuilds a closed day only when a newer sequence arrives (#12448)', async () => {
    const level = (price: string, amount: string) => ({ price: parseAmount(price), amount: parseAmount(amount) });
    const now = new Date();
    const today = utcDayOf(now);
    await tape.recordPrints(MARKET, { prints: [print('p1', '01:00:00', '42')], at: at('01:00:01') });
    await tape.captureBook(MARKET, { bids: [level('40', '1')], asks: [level('42', '1')], at: at('01:00:02') });
    await tape.recordPrints(MARKET, { prints: [{ ...print('t1', '00:00:00', '43'), tradedAt: now }], at: now });
    await tape.captureBook(MARKET, { bids: [level('41', '1')], asks: [level('43', '1')], at: now });

    const source = {
      listed: async () => ({ venueId: VENUE, symbols: [SYMBOL] }),
      trades: async () => [],
      book: async () => ({ bids: [], asks: [] }),
    };
    // First pass builds trades, candles and book_snapshots for both days (6 files).
    expect(await runVenueHistoryOnce({ history: files, venue: { source, store: tape } }, { prints: false, book: false, build: true })).toBe(
      6,
    );
    // Second pass with a new snapshot in the open window: 0 rebuilds (open window keeps its first file, closed day is unchanged).
    await tape.captureBook(MARKET, { bids: [level('41', '2')], asks: [level('43', '2')], at: new Date(now.getTime() + 1000) });
    expect(await runVenueHistoryOnce({ history: files, venue: { source, store: tape } }, { prints: false, book: false, build: true })).toBe(
      0,
    );
    // A new print on the closed day rebuilds trades and candles for that day only (2 files), leaving book_snapshots alone.
    await tape.recordPrints(MARKET, { prints: [print('p2', '02:00:00', '44'), print('p1', '01:00:00', '42')], at: at('02:00:01') });
    expect(await runVenueHistoryOnce({ history: files, venue: { source, store: tape } }, { prints: false, book: false, build: true })).toBe(
      2,
    );
    // Next pass: 0 rebuilds again.
    expect(await runVenueHistoryOnce({ history: files, venue: { source, store: tape } }, { prints: false, book: false, build: true })).toBe(
      0,
    );
  });
});
