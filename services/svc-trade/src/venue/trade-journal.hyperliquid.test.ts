import fs from 'node:fs';
import type http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { tradeJournalSchema } from '@intafaced/contracts/trade-journal-procedures';
import { parseRecording, replayRecording, startHyperliquidVenueServer, type HlRecording } from '@intafaced/venue-hyperliquid';
import { HttpUserVenue } from './http-user-venue.js';
import { readTradeJournal, type JournalVenue } from './trade-journal.js';
import { InMemoryTradeJournalStore } from './trade-journal-store.js';

/**
 * Closed trades on the perp desk: the trade journal read through the real Hyperliquid adapter over the HTTP
 * venue protocol, the way the service reads it, from J-derivatives-03's recorded test-network answers. That run opened
 * and closed an ETH long three times before its first signed action. The venue's funding read (`userFunding`) is in the
 * recording as the venue's documented answer for this account: an empty list, as each round trip opened and closed
 * within one funding hour. Every figure is TEST.
 */

const RECORDING = 'frozen-2026-12-04-J-derivatives-03.json';
const loadRecording = (): HlRecording =>
  parseRecording(
    JSON.parse(fs.readFileSync(new URL(`../../../../packages/venue-hyperliquid/recordings/${RECORDING}`, import.meta.url), 'utf8')),
  );
/** Just after the recording's last fill (2026-12-03T23:38:56Z), so its trades fall within the journal's window. */
const NOW = new Date('2026-12-04T00:00:00.000Z');
const TRADER = `0x${'cd'.repeat(20)}`;

let server: http.Server | null = null;
afterEach(async () => {
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  server = null;
});

/**
 * The journal's venue as the service connects to it: every read from the recording through the venue server, but the
 * 1-minute candles, which the run never read; a venue that answers none keeps the trades with their excursion incomplete.
 */
async function recordedJournalVenue(recording: HlRecording): Promise<{ venue: JournalVenue; misses: () => readonly unknown[] }> {
  const replay = replayRecording(recording, { trader: TRADER });
  const started = await startHyperliquidVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', fetch: replay, clock: () => NOW });
  server = started.server;
  const v = await HttpUserVenue.connect({ baseUrl: started.url, timeoutMs: 5_000 });
  const venue: JournalVenue = {
    venue: v.venue,
    markets: (account) => v.markets(account),
    fills: (account, since) => v.fills(account, since),
    positions: (account) => v.positions(account),
    orderHistory: (account) => v.orderHistory!(account),
    fundingPayments: (account, since) => v.fundingPayments!(account, since),
    candles: async () => ({ venueId: v.venue.id, asOf: NOW, value: [] }),
  };
  return { venue, misses: () => replay.misses };
}

describe('closed trades on the perp desk read from the venue (#12905)', () => {
  it("lists each recorded ETH round trip with its result, the venue's funding read and booked as none", async () => {
    const { venue, misses } = await recordedJournalVenue(loadRecording());
    const account = { venueId: venue.venue.id, owner: TRADER, subAccount: null };
    const read = await readTradeJournal(
      {
        venue: async () => venue,
        account: async () => account,
        ownWallets: async () => [account],
        store: new InMemoryTradeJournalStore(),
        now: () => NOW,
      },
      { owner: TRADER, since: '2026-12-01T00:00:00.000Z', limit: 50 },
      'user-1',
    ).then(
      (answer) => ({ answer, refusal: null }),
      (err: unknown) => ({ answer: null, refusal: err instanceof Error ? err.message : String(err) }),
    );
    // The journal answers: no read of the venue, funding included, refuses it.
    expect(read.refusal).toBeNull();
    const journal = tradeJournalSchema.parse(read.answer);
    expect(misses()).toEqual([]);
    expect(
      journal.trades.map((t) => [t.symbol, t.side, t.entryPrice, t.exitPrice, t.realisedPnl, t.funding, t.fundingPayments, t.netPnl]),
    ).toEqual([
      ['ETH-PERP', 'long', '1616.4', '1616.9', '0.00375', '0', 0, '-0.008374'],
      ['ETH-PERP', 'long', '1605.2', '1602.8', '-0.018', '0', 0, '-0.030028'],
      ['ETH-PERP', 'long', '1654.8', '1654.7', '-0.00073', '0', 0, '-0.012808'],
    ]);
    expect(journal.totals).toMatchObject({ count: 3, netUnknown: 0, netPnl: '-0.05121' });
  });
});
