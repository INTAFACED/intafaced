import { describe, expect, it } from 'vitest';
import { HISTORY_VENUE_PROVENANCE, type HistoryDatasetManifest } from '@intafaced/contracts/trade-history';
import { parseAmount } from '@intafaced/ledger-client';
import { publishedHistorySchemas } from './history-datasets.js';
import { runVenueHistoryOnce, type VenueHistorySource } from './history-jobs.js';
import { partial } from '@intafaced/service-kit/testing';
import {
  newPrintsOf,
  readCompleteness,
  venueDatasetKeyFor,
  type SqlVenueHistory,
  type VenueMarket,
  type VenueTapePrint,
} from './venue-history.js';

// J-cex-spot-15 #10 on the launch desk: the files of a venue market we list are its public prints and book as read.
const print = (tradeId: string, at: number, price = '42'): VenueTapePrint => ({
  tradeId,
  price: parseAmount(price),
  amount: parseAmount('1'),
  takerSide: 'buy',
  tradedAt: new Date(at),
});

describe('the venue tape kept for historical files (J-cex-spot-15 #10)', () => {
  it('keeps only prints not kept yet, oldest first, and calls a read that shares none with what was kept a gap', () => {
    // The venue answers newest first.
    const read = [print('c', 3_000), print('b', 2_000), print('a', 1_000)];
    expect(newPrintsOf(read, new Set(), false)).toEqual({ fresh: [read[2], read[1], read[0]], broken: false });
    // Overlapping what was kept: nothing could fall between the reads.
    expect(newPrintsOf(read, new Set(['a']), true)).toEqual({ fresh: [read[1], read[0]], broken: false });
    // Nothing kept in common with an earlier read: prints may be missing between them.
    expect(newPrintsOf(read, new Set(), true).broken).toBe(true);
    // A read of only kept prints keeps nothing and is no gap.
    expect(newPrintsOf(read, new Set(['a', 'b', 'c']), true)).toEqual({ fresh: [], broken: false });
    // The venue repeating one id in a read keeps it once.
    expect(newPrintsOf([print('d', 4_000), print('d', 4_000)], new Set(), false).fresh).toHaveLength(1);
  });

  it('reads completeness as the share of reads that also returned a kept print, to two decimals', () => {
    expect(readCompleteness(0, 0)).toBe('100.00');
    expect(readCompleteness(4, 4)).toBe('100.00');
    expect(readCompleteness(3, 2)).toBe('66.67');
    expect(readCompleteness(8, 0)).toBe('0.00');
    expect(() => readCompleteness(2, 3)).toThrow(RangeError);
  });

  it("keys a venue file by venue, market, kind and day, apart from our own book's", () => {
    expect(venueDatasetKeyFor({ venueId: 'test-venue', symbol: 'BTC-USDC' }, 'trades', '2026-11-29')).toBe(
      'history:venue:test-venue:BTC-USDC:trades:2026-11-29',
    );
  });

  it("documents the venue files' provenance and reading order, and no account or order field", () => {
    const venue = publishedHistorySchemas('venue');
    expect(venue.provenance).toBe(HISTORY_VENUE_PROVENANCE);
    expect(venue.schemas.map((s) => s.kind)).toEqual(['trades', 'candles', 'book_snapshots']);
    for (const s of venue.schemas) {
      expect(s.provenance).toBe(HISTORY_VENUE_PROVENANCE);
      expect(s.fields.some((f) => /user|account|orderId/i.test(f.name))).toBe(false);
    }
    // Same fields as our own book's files: one file format, two sources.
    const own = publishedHistorySchemas('own_book');
    expect(venue.schemas.map((s) => s.fields.map((f) => f.name))).toEqual(own.schemas.map((s) => s.fields.map((f) => f.name)));
  });
});

/** A built file, as far as the job reads one: it only counts that a file was written. */
const MANIFEST = partial<HistoryDatasetManifest>({ id: 'TEST' });

describe('runVenueHistoryOnce', () => {
  function fakeStore() {
    const calls: string[] = [];
    const store = {
      recordPrints: async (m: VenueMarket, read: { prints: readonly VenueTapePrint[] }) => {
        calls.push(`prints ${m.venueId} ${m.symbol} ${read.prints.length}`);
        return { kept: read.prints.length, broken: false };
      },
      captureBook: async (m: VenueMarket) => {
        calls.push(`book ${m.venueId} ${m.symbol}`);
        return true;
      },
      activeDays: async () => ({ tradeDays: ['2026-11-29'], bookDays: ['2026-11-29'] }),
      buildTrades: async (m: VenueMarket, d: string) => (calls.push(`trades ${m.symbol} ${d}`), MANIFEST),
      buildCandles: async (m: VenueMarket, d: string) => (calls.push(`candles ${m.symbol} ${d}`), MANIFEST),
      buildBook: async (m: VenueMarket, d: string) => (calls.push(`book_snapshots ${m.symbol} ${d}`), MANIFEST),
    };
    return { calls, store: partial<SqlVenueHistory>(store) };
  }
  const source = (fail: string | null = null): VenueHistorySource => ({
    listed: async () => ({ venueId: 'test-venue', symbols: ['AAA-USDC', 'BBB-USDC'] }),
    trades: async (symbol) => {
      if (symbol === fail) throw new Error(`venue down for ${symbol}`);
      return [print(`${symbol}-1`, 1_000)];
    },
    book: async () => ({ bids: [{ price: parseAmount('40'), amount: parseAmount('0.5') }], asks: [] }),
  });

  it('reads each listed market, captures its book on the book tick, and builds its files for each day it has', async () => {
    const { calls, store } = fakeStore();
    const history = { bookIntervalMs: 2000 } as never;
    expect(await runVenueHistoryOnce({ history, venue: { source: source(), store } }, { prints: true, book: false, build: true })).toBe(6);
    expect(calls).toEqual([
      'prints test-venue AAA-USDC 1',
      'trades AAA-USDC 2026-11-29',
      'candles AAA-USDC 2026-11-29',
      'book_snapshots AAA-USDC 2026-11-29',
      'prints test-venue BBB-USDC 1',
      'trades BBB-USDC 2026-11-29',
      'candles BBB-USDC 2026-11-29',
      'book_snapshots BBB-USDC 2026-11-29',
    ]);
    calls.length = 0;
    await runVenueHistoryOnce({ history, venue: { source: source(), store } }, { prints: false, book: true, build: false });
    expect(calls).toEqual(['book test-venue AAA-USDC', 'book test-venue BBB-USDC']);
  });

  it('with a blank book interval captures no book and builds no book file', async () => {
    const { calls, store } = fakeStore();
    const history = { bookIntervalMs: null } as never;
    await runVenueHistoryOnce({ history, venue: { source: source(), store } }, { prints: true, book: true, build: true });
    expect(calls.filter((c) => c.startsWith('book'))).toEqual([]);
  });

  it("reports one market's failed read and goes on with the next; with the door off it does nothing", async () => {
    const { calls, store } = fakeStore();
    const errors: string[] = [];
    const history = { bookIntervalMs: 2000 } as never;
    await runVenueHistoryOnce(
      { history, venue: { source: source('AAA-USDC'), store }, onError: (name) => errors.push(name) },
      { prints: true, book: false, build: true },
    );
    expect(errors).toEqual(['spot.history.venue:AAA-USDC']);
    expect(calls[0]).toBe('prints test-venue BBB-USDC 1');
    expect(await runVenueHistoryOnce({ history, venue: null }, { prints: true, book: true, build: true })).toBe(0);
  });

  it('uses daysToBuild when available and skips rebuilding days that are already up to date (#12448)', async () => {
    const calls: string[] = [];
    const store = partial<SqlVenueHistory>({
      recordPrints: async () => ({ kept: 0, broken: false }),
      activeDays: async () => {
        calls.push('activeDays');
        return { tradeDays: ['2026-11-29'], bookDays: ['2026-11-29'] };
      },
      daysToBuild: async () => {
        calls.push('daysToBuild');
        return { tradeDays: [], candleDays: [], bookDays: [] };
      },
      buildTrades: async (m: VenueMarket, d: string) => (calls.push(`trades ${m.symbol} ${d}`), MANIFEST),
      buildCandles: async (m: VenueMarket, d: string) => (calls.push(`candles ${m.symbol} ${d}`), MANIFEST),
      buildBook: async (m: VenueMarket, d: string) => (calls.push(`book_snapshots ${m.symbol} ${d}`), MANIFEST),
    } as Record<string, unknown>);
    const history = { bookIntervalMs: 2000 } as never;
    const built = await runVenueHistoryOnce({ history, venue: { source: source(), store } }, { prints: false, book: false, build: true });
    expect(built).toBe(0);
    expect(calls).toEqual(['daysToBuild', 'daysToBuild']);
  });
});
