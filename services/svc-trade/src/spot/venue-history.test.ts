import { describe, expect, it } from 'vitest';
import { type HistoryDatasetManifest } from '@intafaced/contracts/trade-history';
import { parseAmount } from '@intafaced/ledger-client';
import { runVenueHistoryOnce, type VenueHistorySource } from './history-jobs.js';
import { partial } from '@intafaced/service-kit/testing';
import { type SqlVenueHistory, type VenueMarket, type VenueTapePrint } from './venue-history.js';

// J-cex-spot-15 #10 on the launch desk: the files of a venue market we list are its public prints and book as read.
const print = (tradeId: string, at: number, price = '42'): VenueTapePrint => ({
  tradeId,
  price: parseAmount(price),
  amount: parseAmount('1'),
  takerSide: 'buy',
  tradedAt: new Date(at),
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
