import fs from 'node:fs';
import type http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { div, formatAmount, parseAmount, sub } from '@intafaced/ledger-client/money';
import { parseRecording, replayRecording, startHyperliquidVenueServer, type HlRecording } from '@intafaced/venue-hyperliquid';
import type { UserVenueReads, VenueSpotNow } from '@intafaced/venue-contracts';
import { HttpUserVenue } from './http-user-venue.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { UserVenueDoor } from './user-venue-door.js';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate, type ShownListing, type VenueRoutingGate } from './venue-listing.js';

const RECORDING = 'frozen-2026-12-04-J-cex-spot-01.json';
const loadRecording = (): HlRecording =>
  parseRecording(
    JSON.parse(fs.readFileSync(new URL(`../../../../packages/venue-hyperliquid/recordings/${RECORDING}`, import.meta.url), 'utf8')),
  );
const NOW = new Date('2026-12-03T22:40:00.000Z');
const TRADER = `0x${'ab'.repeat(20)}`;

let server: http.Server | null = null;
afterEach(async () => {
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  server = null;
});

function gate(): VenueRoutingGate {
  const shown: ShownListing = {
    version: 1,
    opensAt: new Date(NOW.getTime() - 3_600_000),
    delistsAt: null,
    routing: 'show',
    open: true,
    delisted: false,
    maxOrderQty: null,
    maxOrderNotional: null,
  };
  const real = new StoreVenueRoutingGate(listedTestStore([]));
  return { shown: async () => new Map([['PURR-USDC', shown]]), admitPlace: (venueId, intent, at) => real.admitPlace(venueId, intent, at) };
}

async function tickers(recording: HlRecording, more: Partial<HttpUserVenue & UserVenueReads> = {}) {
  const replay = replayRecording(recording, { trader: TRADER });
  const started = await startHyperliquidVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', fetch: replay, clock: () => NOW });
  server = started.server;
  const door = new UserVenueDoor({
    connect: async () => Object.assign(await HttpUserVenue.connect({ baseUrl: started.url, timeoutMs: 5_000 }), more),
    appEnv: 'test',
    store: new InMemoryPreparedActionStore(),
    stepUp: { require: async () => ({ stepUpEventId: 'x', consumedAt: null, replayed: false }) },
    builder: null,
    slippageCapBps: null,
    closeSlippageBps: 1000,
    spreadLimitBps: 100,
    now: () => NOW,
    listings: gate(),
  });
  const read = await door.publicTickers();
  return { read, row: read.value['PURR-USDC'], misses: replay.misses };
}

function recorded(recording: HlRecording, type: string): unknown {
  const call = recording.calls.find((c) => (c.request as { type?: string }).type === type);
  if (!call) throw new Error(`${RECORDING} holds no ${type} answer`);
  return call.answer;
}

describe('a spot market on the venue tickers: the day as the venue publishes it (#12980)', () => {
  it("PURR-USDC's 24h volumes are the venue's own day figures, not the sum of its last 10 trades", async () => {
    const recording = loadRecording();
    const [, ctxs] = recorded(recording, 'spotMetaAndAssetCtxs') as [unknown, { coin: string; dayNtlVlm: string; dayBaseVlm: string }[]];
    const day = ctxs.find((c) => c.coin === 'PURR/USDC')!;
    const trades = recorded(recording, 'recentTrades') as { px: string; time: number }[];
    expect(trades).toHaveLength(10);

    const { row, misses } = await tickers(recording);
    expect(misses).toEqual([]);
    expect(row?.quoteVolume).not.toBe('132.2619');
    expect(Number(row?.quoteVolume)).toBe(Number(day.dayNtlVlm));
    expect(Number(row?.baseVolume)).toBe(Number(day.dayBaseVlm));
    expect(row?.high).toBeNull();
    expect(row?.low).toBeNull();
    expect(row?.last).toBe(trades[0]!.px);
    expect(row?.lastAt).toBe(new Date(trades[0]!.time).toISOString());
  });

  it("PURR-USDC's 24h move is its last price against the venue's own price 24 hours ago (#13386)", async () => {
    const recording = loadRecording();
    const [, ctxs] = recorded(recording, 'spotMetaAndAssetCtxs') as [unknown, { coin: string; prevDayPx: string }[]];
    const open = parseAmount(ctxs.find((c) => c.coin === 'PURR/USDC')!.prevDayPx);
    const last = parseAmount((recorded(recording, 'recentTrades') as { px: string }[])[0]!.px);

    const { row } = await tickers(recording);
    expect(row).toMatchObject({
      open: formatAmount(open),
      change: formatAmount(sub(last, open)),
      changePct: formatAmount(div(sub(last, open), open)),
    });
  });

  it('where the venue answers no day figures, the move and the volumes are unknown (null), never a part of a day', async () => {
    const full = loadRecording();
    const without: HlRecording = {
      ...full,
      calls: full.calls.filter((c) => (c.request as { type?: string }).type !== 'spotMetaAndAssetCtxs'),
    };
    const { row } = await tickers(without);
    expect(row).toMatchObject({
      symbol: 'PURR-USDC',
      high: null,
      low: null,
      baseVolume: null,
      quoteVolume: null,
      change: null,
      changePct: null,
    });
    expect(row?.last).not.toBeNull();
  });

  // Catches: a coin's price that is another when the venue tells all coins at once, or a coin it leaves out shown without its price.
  it('reads the same row from one answer for every coin as from a question for each', async () => {
    const recording = loadRecording();
    const { row } = await tickers(recording);
    const [bids, asks] = (recorded(recording, 'l2Book') as { levels: { px: string }[][] }).levels;
    const newest = (recorded(recording, 'recentTrades') as { px: string; time: number }[])[0]!;
    const told: VenueSpotNow = {
      symbol: 'PURR-USDC',
      bid: parseAmount(bids![0]!.px),
      ask: parseAmount(asks![0]!.px),
      newest: {
        tradeId: 'TEST',
        symbol: 'PURR-USDC',
        price: parseAmount(newest.px),
        amount: 1n,
        takerSide: null,
        tradedAt: new Date(newest.time),
      },
    };
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    const asked: string[] = [];
    const spotNow = async (value: readonly VenueSpotNow[]) => ({ venueId: 'x', value, asOf: NOW });
    const alone = { bestPrices: async () => Promise.reject(new Error('asked alone')) };
    expect((await tickers(recording, { spotNow: () => spotNow([told]), ...alone })).row).toEqual(row);
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    expect((await tickers(recording, { spotNow: () => (asked.push('all'), spotNow([])) })).row).toEqual(row);
    expect(asked).toEqual(['all']);
  });
});
