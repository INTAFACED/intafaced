/**
 * J-cex-spot-15 #10 on the launch desk (real PostgreSQL): the venue's public prints and book on a market we list, kept
 * as read, and the files built from them.
 *   - each print is kept once, numbered in reading order; a read that shares none with what was kept names a gap
 *     between the two kept prints either side, and the day's completeness counts it
 *   - the trades, candles and book files hold exactly what was kept, their sha256 is of their bytes, and a rebuild of
 *     an open window keeps the file first published
 *   - an empty book is not captured; a venue file is never corrected; our own book's files stay apart
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { parseAmount } from '@intafaced/ledger-client';
import { SqlHistoryDatasets } from './history-datasets.js';
import { runVenueHistoryOnce } from './history-jobs.js';
import { SqlVenueHistory, type VenueTapePrint } from './venue-history.js';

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

  it('runVenueHistoryOnce skips already-built open and closed days, and rebuilds a closed day only when a newer sequence arrives (#12448)', async () => {
    const level = (price: string, amount: string) => ({ price: parseAmount(price), amount: parseAmount(amount) });
    const now = new Date();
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
