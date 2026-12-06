import fs from 'node:fs';
import type http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { div, formatAmount, parseAmount, sub } from '@intafaced/ledger-client/money';
import { parseRecording, replayRecording, startHyperliquidVenueServer, type HlRecording } from '@intafaced/venue-hyperliquid';
import { HttpUserVenue } from './http-user-venue.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { UserVenueDoor } from './user-venue-door.js';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate, type ShownListing, type VenueRoutingGate } from './venue-listing.js';

/**
 * A spot market's day on the venue tickers (`GET /api/v1/venue/tickers`, J-cex-spot-14 #8), through the real
 * Hyperliquid adapter over the HTTP venue protocol, from J-cex-spot-01's recorded test-network answers. The venue's
 * `recentTrades` answers its last 10 trades only, so a day summed from them is a part of a day: PURR/USDC read 132.2619
 * USDC from those 10. The day's volume is the venue's own 24-hour figure, and a figure it does not publish is null.
 * Every figure is TEST.
 */

const RECORDING = 'frozen-2026-12-04-J-cex-spot-01.json';
/** The recording as main held it on 4 Dec, frozen under a dated name: the daily run rewrites its `<journey>-hl-venue.json`. */
const loadRecording = (): HlRecording =>
  parseRecording(
    JSON.parse(fs.readFileSync(new URL(`../../../../packages/venue-hyperliquid/recordings/${RECORDING}`, import.meta.url), 'utf8')),
  );
/** Just after the recording's newest PURR/USDC print (2026-12-03T22:35:18.703Z), so all ten fall within the day. */
const NOW = new Date('2026-12-03T22:40:00.000Z');
/** The recording is made for `<trader>`; these public reads name no account, so any TEST address replays them. */
const TRADER = `0x${'ab'.repeat(20)}`;

let server: http.Server | null = null;
afterEach(async () => {
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  server = null;
});

/** PURR-USDC shown and open; nothing else listed. */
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

async function tickers(recording: HlRecording) {
  const replay = replayRecording(recording, { trader: TRADER });
  const started = await startHyperliquidVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', fetch: replay, clock: () => NOW });
  server = started.server;
  const door = new UserVenueDoor({
    connect: () => HttpUserVenue.connect({ baseUrl: started.url, timeoutMs: 5_000 }),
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

/** The recorded answer the venue gave for `type`. */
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
    // The ten recorded prints sum to 132.2619 USDC; the venue's own day is its published figure.
    expect(row?.quoteVolume).not.toBe('132.2619');
    expect(Number(row?.quoteVolume)).toBe(Number(day.dayNtlVlm));
    expect(Number(row?.baseVolume)).toBe(Number(day.dayBaseVlm));
    // The venue publishes no day's high or low: unknown, never the range of ten prints.
    expect(row?.high).toBeNull();
    expect(row?.low).toBeNull();
    // The last price is still the newest print.
    expect(row?.last).toBe(trades[0]!.px);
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
});
