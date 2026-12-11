import fs from 'node:fs';
import type http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { TRADE_JOURNAL_MAX_TRADES, tradeJournalSchema } from '@intafaced/contracts/trade-journal-procedures';
import {
  FILLS_PAGE_CAP,
  parseRecording,
  replayRecording,
  startHyperliquidVenueServer,
  type HlRecording,
} from '@intafaced/venue-hyperliquid';
import { HttpUserVenue } from './http-user-venue.js';
import { readTradeJournal, type JournalVenue } from './trade-journal.js';
import { InMemoryTradeJournalStore } from './trade-journal-store.js';

const RECORDING = 'frozen-2026-12-04-J-derivatives-03.json';
const loadRecording = (): HlRecording =>
  parseRecording(
    JSON.parse(fs.readFileSync(new URL(`../../../../packages/venue-hyperliquid/recordings/${RECORDING}`, import.meta.url), 'utf8')),
  );
const NOW = new Date('2026-12-04T00:00:00.000Z');
const TRADER = `0x${'cd'.repeat(20)}`;

let server: http.Server | null = null;
afterEach(async () => {
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  server = null;
});

async function recordedJournalVenue(
  recording: HlRecording,
  replay: ReturnType<typeof replayRecording> = replayRecording(recording, { trader: TRADER }),
): Promise<{ venue: JournalVenue; misses: () => readonly unknown[] }> {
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

// J-portfolio-18 #8, through the Hyperliquid adapter the production desk reads (behind its own venue server and our
// HttpUserVenue client), with the venue's userFillsByTime answered as Hyperliquid answers it: oldest first from
// startTime (inclusive), at most FILLS_PAGE_CAP fills an answer. Every other read is the frozen recording. Every figure
// is TEST.
describe('J-portfolio-18 #8 every closed trade once across the venue pages of fills', () => {
  const COIN = 'BTC';
  const TRADES = 85;
  const PER_ORDER = 6;
  const ORDERS_A_SIDE = 4;
  const LOT = '0.01';
  const T0 = Date.parse('2026-12-02T00:00:00.000Z');

  type HlFill = Record<string, string | number | boolean>;
  /** One long round trip after another on BTC: each order fills against PER_ORDER makers in the same millisecond. */
  function venueFills(): { fills: HlFill[]; trips: { opens: string; fillIds: string[] }[] } {
    const fills: HlFill[] = [];
    const trips: { opens: string; fillIds: string[] }[] = [];
    let tid = 1;
    let at = T0;
    const fill = (side: 'B' | 'A', px: string, startPosition: string, time: number, sz = LOT, closedPnl = '1.0'): HlFill => ({
      coin: COIN,
      px,
      sz,
      side,
      time,
      startPosition,
      dir: side === 'B' ? 'Open Long' : 'Close Long',
      closedPnl: side === 'B' ? '0.0' : closedPnl,
      hash: `0x${'0'.repeat(63)}${tid % 10}`,
      oid: 1_000 + Math.floor(tid / PER_ORDER),
      crossed: true,
      fee: '0.01',
      tid: tid++,
      feeToken: 'USDC',
    });
    const lots = (n: number) => (n / 100).toFixed(2);
    for (let t = 0; t < TRADES; t++) {
      const ids: string[] = [];
      let held = 0;
      for (const side of ['B', 'A'] as const)
        for (let o = 0; o < ORDERS_A_SIDE; o++) {
          at += 1_000;
          for (let m = 0; m < PER_ORDER; m++) {
            const f = fill(side, side === 'B' ? '60000.0' : '60100.0', lots(held), at);
            held += side === 'B' ? 1 : -1;
            fills.push(f);
            ids.push(`${at}:${COIN}:${f.tid}`);
          }
        }
      trips.push({ opens: ids[0]!, fillIds: ids });
    }
    // The trade opened by one fill and closed by a single fill.
    at += 60_000;
    const open = fill('B', '61000.0', '0.00', at, '0.05');
    at += 60_000;
    const close = fill('A', '61200.0', '0.05', at, '0.05', '10.0');
    fills.push(open, close);
    trips.push({ opens: `${open.time}:${COIN}:${open.tid}`, fillIds: [open, close].map((f) => `${f.time}:${COIN}:${f.tid}`) });
    return { fills, trips };
  }

  // Catches: a journal that misses or doubles trades once the venue answers fills in more than one page (journey step
  // J-portfolio-18 #8); the stack's TEST venue answers in one page and types cannot see a page edge, so nothing else does.
  it('lists more closed fills than one venue page as each round trip once, none missing or doubled, and the single-fill close as one trade', async () => {
    const { fills, trips } = venueFills();
    expect(fills.length).toBeGreaterThan(2 * FILLS_PAGE_CAP);
    const pages: number[] = [];
    const replay = replayRecording(loadRecording(), { trader: TRADER });
    const paged = Object.assign(
      async (input: string, init: Parameters<typeof replay>[1]) => {
        const body = JSON.parse(init.body) as { type?: string; startTime?: number };
        if (body.type !== 'userFillsByTime') return replay(input, init);
        const page = fills.filter((f) => Number(f.time) >= Number(body.startTime)).slice(0, FILLS_PAGE_CAP);
        pages.push(page.length);
        return { ok: true, status: 200, text: async () => JSON.stringify(page) };
      },
      { misses: replay.misses },
    );
    const { venue, misses } = await recordedJournalVenue(loadRecording(), paged);
    const account = { venueId: venue.venue.id, owner: TRADER, subAccount: null };
    const journal = tradeJournalSchema.parse(
      await readTradeJournal(
        {
          venue: async () => venue,
          account: async () => account,
          ownWallets: async () => [account],
          store: new InMemoryTradeJournalStore(),
          now: () => NOW,
        },
        { owner: TRADER, since: '2026-12-01T00:00:00.000Z', limit: TRADE_JOURNAL_MAX_TRADES },
        'user-1',
      ),
    );
    expect(misses()).toEqual([]);
    const btc = journal.trades.filter((t) => t.symbol === 'BTC-PERP');
    expect(journal.totals.count).toBe(trips.length);
    expect(btc).toHaveLength(trips.length);
    expect(new Set(btc.map((t) => t.tradeId)).size).toBe(trips.length);
    // Each round trip once, with exactly its own fills, in the venue's order, none on another trade.
    const want = new Map(trips.map((t) => [t.opens, t.fillIds]));
    for (const t of btc) expect([t.tradeId, t.fills.map((f) => f.fillId)]).toEqual([t.tradeId, want.get(t.tradeId)]);
    const shown = btc.flatMap((t) => t.fills.map((f) => f.fillId));
    expect(shown).toHaveLength(fills.length);
    expect(new Set(shown).size).toBe(fills.length);
    // The single-fill close: one round trip, its one opening fill and its one closing fill.
    const single = btc.find((t) => t.tradeId === trips.at(-1)!.opens)!;
    expect([single.side, single.entryPrice, single.exitPrice, single.realisedPnl, single.fills.length]).toEqual([
      'long',
      '61000',
      '61200',
      '10',
      2,
    ]);
    // The venue answered in more than one page, the boundary inside one order's same-millisecond fills.
    expect(pages.length).toBeGreaterThan(2);
    expect(pages.slice(0, 2)).toEqual([FILLS_PAGE_CAP, FILLS_PAGE_CAP]);
    // Each next page starts at the last page's final millisecond, so the venue sent some fills twice.
    expect(pages.reduce((a, b) => a + b, 0)).toBeGreaterThan(fills.length);
  });
});
