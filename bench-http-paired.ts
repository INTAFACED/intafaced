import http from 'node:http';
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { parseAmount } from '@intafaced/ledger-client/money';
import { isLastingWire, venueWireText } from '@intafaced/venue-contracts';
import { PracticeVenue } from '../../packages/venue-practice/src/venue.js';
import { PracticeStore } from '../../packages/venue-practice/src/store.js';
import { userVenueHandler } from '../../packages/venue-hyperliquid/src/http-server.js';
import { HttpUserVenue } from './src/venue/http-user-venue.js';
import { UserVenueDoor } from './src/venue/user-venue-door.js';
import { InMemoryPreparedActionStore } from './src/venue/prepared-action-store.js';
import { StoreVenueRoutingGate } from './src/venue/venue-listing.js';
import { MemoryVenueListingStore, type VenueLimitVersion, type VenueListingVersion } from './src/venue/venue-listing-store.js';

const LABEL = process.argv[2] ?? 'base';
const TICKS = Number(process.argv[3] ?? '120');
const READERS = Number(process.argv[4] ?? '10');

const MAIN_COINS = Array.from({ length: 260 }, (_, i) => (i === 0 ? 'BTC' : i === 1 ? 'ETH' : i === 2 ? 'SOL' : `M${i}`));
const XYZ_COINS = Array.from({ length: 64 }, (_, i) => (i === 0 ? 'xyz:TSLA' : i === 1 ? 'xyz:NVDA' : i === 2 ? 'xyz:GOLD' : `xyz:S${i}`));
const ALL_324 = [...MAIN_COINS, ...XYZ_COINS];

const cpuMs = () => {
  const u = process.cpuUsage();
  return (u.user + u.system) / 1000;
};

async function run() {
  const baseMs = Date.UTC(2026, 11, 29, 4, 0, 0);
  const clock = { now: baseMs };
  const store = new PracticeStore(':memory:');
  const listed = ALL_324.map((coin) => ({
    coin,
    dex: coin.startsWith('xyz:') ? 'xyz' : null,
    szDecimals: 4,
    maxLeverage: 20,
    onlyIsolated: coin.startsWith('xyz:'),
    marginTiers: [{ from: '0', maxLeverage: 20 }],
    ...(coin.startsWith('xyz:') ? { feeTerms: { kind: 'account' as const, rateFactor: parseAmount('1') } } : {}),
  }));

  const venue = new PracticeVenue({
    id: 'intafaced-practice',
    displayName: 'Practice',
    appEnv: 'test',
    chainId: 84_532,
    deposit: null,
    store,
    markets: listed,
    clock: () => new Date(clock.now),
    start: parseAmount('100000'),
    noStart: [],
    addresses: null,
    history: {
      candles: async () => [],
      candlesSoFar: async () => ({ rows: [], wholeToMs: clock.now }),
      wideBook: async ({ coin }) => ({ coin, timeMs: clock.now, bids: [], asks: [] }),
      fundingHistory: async () => [],
    },
    followBooks: () => {},
  });

  const prices = ALL_324.map((_, i) => 100 + i);
  for (let i = 0; i < ALL_324.length; i += 1) {
    const px = prices[i]!.toFixed(2);
    venue.onPrices({
      coin: ALL_324[i]!,
      mark: px,
      oracle: px,
      dayOpen: '99.0',
      funding: '0.0000125',
      openInterest: '100.0',
      dayBaseVolume: '50.0',
      dayVolume: String(1_000_000 - i * 1_000),
    });
  }
  for (const coin of ['BTC', 'ETH', 'SOL']) {
    venue.onBook({
      coin,
      timeMs: clock.now,
      bids: [{ px: '99.95', sz: '10' }],
      asks: [{ px: '100.05', sz: '10' }],
    });
  }

  const httpStats = { s304: 0, delta: 0, full: 0, deltaBytes: 0, fullBytes: 0 };
  const rawHandler = userVenueHandler(venue, { chainId: 84_532, deposit: null });
  const server = http.createServer((req, res) => {
    const origWH = res.writeHead.bind(res);
    const origEnd = res.end.bind(res);
    let st = 0;
    let hdrs: Record<string, unknown> = {};
    Reflect.set(res, 'writeHead', (code: number, h?: Record<string, unknown>) => {
      st = code;
      hdrs = h ?? {};
      return Reflect.apply(origWH, res, [code, h]);
    });
    Reflect.set(res, 'end', (body?: string | Buffer) => {
      const len = body ? Buffer.byteLength(body) : 0;
      if (st === 304) httpStats.s304 += 1;
      else if (hdrs['x-venue-rows-base']) {
        httpStats.delta += 1;
        httpStats.deltaBytes += len;
      } else {
        httpStats.full += 1;
        httpStats.fullBytes += len;
      }
      return Reflect.apply(origEnd, res, [body]);
    });
    rawHandler(req, res);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as { port: number };
  const httpVenue = await HttpUserVenue.connect({ baseUrl: `http://127.0.0.1:${port}`, timeoutMs: 5_000 });

  // Wire UserVenueDoor identically to #20008's bench-market-views.ts, but backed by real HttpUserVenue!
  const initialMarkets = (await httpVenue.markets(null)).value;
  const listings: VenueListingVersion[] = initialMarkets.map(({ symbol }) => ({
    venueId: 'intafaced-practice',
    symbol,
    version: 1,
    change: 'listing',
    opensAt: new Date(baseMs - 1000),
    delistsAt: null,
    routing: 'show',
    approvalId: symbol,
    proposerId: 'TEST',
    approverId: 'TEST',
    executorId: 'TEST',
    reason: 'TEST',
    recordedAt: new Date(baseMs),
  }));
  const limits: VenueLimitVersion[] = [];
  const listingStore = Object.assign(new MemoryVenueListingStore(), {
    latestListings: async () => listings,
    latestLimitsBySymbol: async () => limits,
  });
  const door = new UserVenueDoor({
    connect: async () => httpVenue,
    appEnv: 'test',
    store: new InMemoryPreparedActionStore(),
    stepUp: { require: async () => ({ stepUpEventId: 'test', consumedAt: null, replayed: false }) },
    builder: null,
    slippageCapBps: null,
    closeSlippageBps: null,
    now: () => new Date(clock.now),
    listings: new StoreVenueRoutingGate(listingStore),
    maintenanceBoard: async () => ({ windows: [] }),
  });

  // Warmup
  for (let w = 0; w < 5; w += 1) {
    clock.now += 3_000;
    for (let i = 0; i < 324; i += 1) {
      if ((i + w * 7) % 5 === 0) {
        prices[i] = Number((prices[i]! + ((i + w) % 2 === 0 ? 0.01 : -0.01)).toFixed(2));
        const px = prices[i]!.toFixed(2);
        venue.onPrices({
          coin: ALL_324[i]!,
          mark: px,
          oracle: px,
          dayOpen: '99.0',
          funding: '0.0000125',
          openInterest: '100.0',
          dayBaseVolume: '50.0',
          dayVolume: String(1_000_000 - i * 1_000),
        });
      }
    }
    const [m, t] = await Promise.all([door.markets(), door.publicTickers()]);
    venueWireText(m);
    venueWireText(t);
  }

  httpStats.s304 = httpStats.delta = httpStats.full = httpStats.deltaBytes = httpStats.fullBytes = 0;
  let httpOnlyCpuMs = 0;
  let e2eDoor1CpuMs = 0;
  let e2eReadersCpuMs = 0;
  let unchangedSameRef = 0;
  let unchangedTotal = 0;
  let prevMarkets: readonly unknown[] | null = null;
  const digest = createHash('sha256');
  const wall0 = performance.now();

  for (let tick = 1; tick <= TICKS; tick += 1) {
    clock.now += 3_000;
    const moved = new Set<number>();
    // Mutate 20% of perpetuals (65 markets) each tick, matching #20008's benchmark
    for (let i = 0; i < 324; i += 1) {
      if ((i + tick * 7) % 5 === 0) {
        moved.add(i);
        prices[i] = Number((prices[i]! + ((i + tick) % 2 === 0 ? 0.01 : -0.01)).toFixed(2));
        const px = prices[i]!.toFixed(2);
        venue.onPrices({
          coin: ALL_324[i]!,
          mark: px,
          oracle: px,
          dayOpen: '99.0',
          funding: '0.0000125',
          openInterest: '100.0',
          dayBaseVolume: '50.0',
          dayVolume: String(1_000_000 - i * 1_000),
        });
      }
    }

    // Part 1: Direct upstream HTTP transport (test-venue <-> HttpUserVenue)
    const h0 = cpuMs();
    const [mRaw] = await Promise.all([httpVenue.markets(null), httpVenue.perpetualPrices!(), httpVenue.spotNow!(), httpVenue.spotDays!()]);
    httpOnlyCpuMs += cpuMs() - h0;
    if (prevMarkets && prevMarkets.length === mRaw.value.length) {
      for (let i = 0; i < mRaw.value.length; i += 1) {
        if (!moved.has(i)) {
          unchangedTotal += 1;
          if (mRaw.value[i] === prevMarkets[i]) unchangedSameRef += 1;
        }
      }
    }
    prevMarkets = mRaw.value;

    // Part 2: End-to-end through UserVenueDoor (#20001 + #20008) + venueWireText() on a fresh tick
    clock.now += 3_000;
    for (let i = 0; i < 324; i += 1) {
      if ((i + tick * 11) % 5 === 0) {
        prices[i] = Number((prices[i]! + ((i + tick) % 2 === 0 ? 0.01 : -0.01)).toFixed(2));
        const px = prices[i]!.toFixed(2);
        venue.onPrices({
          coin: ALL_324[i]!,
          mark: px,
          oracle: px,
          dayOpen: '99.0',
          funding: '0.0000125',
          openInterest: '100.0',
          dayBaseVolume: '50.0',
          dayVolume: String(1_000_000 - i * 1_000),
        });
      }
    }
    const d0 = cpuMs();
    const [dm, dt] = await Promise.all([door.markets(), door.publicTickers()]);
    const dmText = venueWireText(dm);
    const dtText = venueWireText(dt);
    e2eDoor1CpuMs += cpuMs() - d0;
    digest.update(dmText).update('|').update(dtText);

    const r0 = cpuMs();
    for (let r = 0; r < READERS; r += 1) {
      const [rm, rt] = await Promise.all([door.markets(), door.publicTickers()]);
      venueWireText(rm);
      venueWireText(rt);
    }
    e2eReadersCpuMs += cpuMs() - r0;
  }

  const probeM = await httpVenue.markets(null);
  const [probeDm, probeDt] = await Promise.all([door.markets(), door.publicTickers()]);
  const cacheFlags = {
    httpMarketsLasting: isLastingWire(probeM.value),
    doorMarketsLasting: isLastingWire(probeDm.value),
    doorTickersLasting: isLastingWire(probeDt.value),
  };

  const wallMs = performance.now() - wall0;
  server.close();
  store.close();

  console.log(
    JSON.stringify({
      label: LABEL,
      ticks: TICKS,
      marketCount: initialMarkets.length,
      cacheFlags,
      httpStats,
      totalWireBytes: httpStats.deltaBytes + httpStats.fullBytes,
      unchangedRowRefHitPct: unchangedTotal > 0 ? Number(((unchangedSameRef / unchangedTotal) * 100).toFixed(1)) : 0,
      httpOnlyCpuMs: Number(httpOnlyCpuMs.toFixed(1)),
      e2eDoor1CpuMs: Number(e2eDoor1CpuMs.toFixed(1)),
      e2eReadersCpuMs: Number(e2eReadersCpuMs.toFixed(1)),
      combinedCpuMs: Number((httpOnlyCpuMs + e2eDoor1CpuMs + e2eReadersCpuMs).toFixed(1)),
      wallMs: Number(wallMs.toFixed(1)),
      digest: digest.digest('hex').slice(0, 16),
    }),
  );
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
