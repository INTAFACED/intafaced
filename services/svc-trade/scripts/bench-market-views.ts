/**
 * What the public prices and the list of markets cost the door, with everything it asks answered from memory. TEST figures only.
 *
 *   node --expose-gc --import tsx scripts/bench-market-views.ts [path of the door module to measure]
 *
 * 324 perpetuals and 3 coins, a fifth of the perpetuals moved at every tick, 200 ticks with one `publicTickers()` and one
 * `markets()` each. As the real adapter does, a row that didn't move stays the object it was. The digest covers every answer.
 */
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { partial } from '@intafaced/service-kit/testing';
import { parseAmount } from '@intafaced/ledger-client/money';
import { encodeVenueWire, lastingWire, venueWireText, type UserVenueMarket, type VenuePerpetualPrice } from '@intafaced/venue-contracts';
import { InMemoryPreparedActionStore } from '../src/venue/prepared-action-store.js';
import { StoreVenueRoutingGate } from '../src/venue/venue-listing.js';
import { MemoryVenueListingStore, type VenueLimitVersion, type VenueListingVersion } from '../src/venue/venue-listing-store.js';

const PERPS = 324;
const COINS = 3;
const TICKS = 200;
const RUNS = 3;
/** How many people's polls each tick answers in the second figure, texts written as the route writes them. */
const READERS = Number(process.env.READERS ?? 10);
const START = Date.parse('2026-12-29T00:00:00.000Z');
const a = parseAmount;

const { UserVenueDoor } = (await import(
  process.argv[2] ?? '../src/venue/user-venue-door.js'
)) as typeof import('../src/venue/user-venue-door.js');

const marketOf = (i: number): UserVenueMarket => {
  const perp = i < PERPS;
  const base = i === 7 ? 'BTC' : `T${i}`;
  return Object.freeze(
    partial<UserVenueMarket>({
      symbol: perp ? `${base}-PERP` : `${base}-USDC`,
      kind: perp ? 'perpetual' : 'spot',
      baseAsset: base,
      quoteAsset: 'USDC',
      status: 'trading',
      tickSize: a('0.01'),
      lotSize: a('0.001'),
      mark: { known: true, value: a('100') },
      session: { known: false },
      feed: { known: false },
    }),
  );
};
const priceOf = (i: number, tick: number): VenuePerpetualPrice =>
  Object.freeze({
    symbol: i === 7 ? 'BTC-PERP' : `T${i}-PERP`,
    markPrice: a(`${100 + i}.${1000 + tick}`),
    indexPrice: a(`${100 + i}.${1001 + tick}`),
    openPrice: a(`${99 + i}.5`),
    baseVolume: a(`${10_000 + tick}.25`),
    volume: a(`${1_000_000 + tick}.75`),
  });
const moves = (i: number, tick: number): boolean => i % 5 === tick % 5;

async function once() {
  let now = START;
  let tick = 0;
  let markets = Array.from({ length: PERPS + COINS }, (_, i) => marketOf(i));
  let prices = Array.from({ length: PERPS }, (_, i) => priceOf(i, 0));
  const read = <T extends object>(value: T) => ({
    venueId: 'test-venue',
    value: lastingWire(value),
    asOf: new Date(now),
    reportedAt: new Date(now),
  });
  const venue = {
    venue: { id: 'test-venue', displayName: 'TEST venue', environment: 'test' },
    markets: async () => read(markets),
    perpetualPrices: async () => read(prices),
    spotNow: async () =>
      read(
        markets.slice(PERPS).map(({ symbol }) => ({
          symbol,
          bid: a('9.9'),
          ask: a('10.1'),
          newest: { tradeId: 'TEST', symbol, price: a('10'), amount: a('1'), takerSide: null, tradedAt: new Date(START) },
        })),
      ),
    spotDays: async () => read(markets.slice(PERPS).map(({ symbol }) => ({ symbol, openPrice: a('9'), volume: a('100') }))),
  };
  const listings: VenueListingVersion[] = markets.map(({ symbol }) => ({
    venueId: 'test-venue',
    symbol,
    version: 1,
    change: 'listing',
    opensAt: new Date(START - 1000),
    delistsAt: null,
    routing: 'show',
    approvalId: symbol,
    proposerId: 'TEST',
    approverId: 'TEST',
    executorId: 'TEST',
    reason: 'TEST',
    recordedAt: new Date(START),
  }));
  const limits: VenueLimitVersion[] = [];
  // The store in front of Postgres hands out the same rows until its short memory runs out.
  const store = Object.assign(new MemoryVenueListingStore(), {
    latestListings: async () => listings,
    latestLimitsBySymbol: async () => limits,
  });
  const door = new UserVenueDoor({
    connect: async () => venue as never,
    appEnv: 'test',
    store: new InMemoryPreparedActionStore(),
    stepUp: { require: async () => ({ stepUpEventId: 'test', consumedAt: null, replayed: false }) },
    builder: null,
    slippageCapBps: null,
    closeSlippageBps: null,
    now: () => new Date(now),
    listings: new StoreVenueRoutingGate(store),
    maintenanceBoard: async () => ({ windows: [] }),
  });
  await door.publicTickers();
  await door.markets();
  const digest = createHash('sha256');
  let cpuMs = 0;
  let repliesMs = 0;
  let bytes = 0;
  for (tick = 1; tick <= TICKS; tick++) {
    now += 1000;
    prices = prices.map((p, i) => (moves(i, tick) ? priceOf(i, tick) : p));
    markets = markets.map((m, i) =>
      i < PERPS && moves(i, tick) ? Object.freeze({ ...m, mark: { known: true, value: prices[i]!.markPrice } }) : m,
    );
    globalThis.gc?.();
    const heap = process.memoryUsage().heapUsed;
    const from = performance.now();
    const tickers = await door.publicTickers();
    const listed = await door.markets();
    cpuMs += performance.now() - from;
    bytes += process.memoryUsage().heapUsed - heap;
    const asked = performance.now();
    const texts: string[] = [];
    for (let reader = 0; reader < READERS; reader++)
      texts.push(venueWireText(await door.publicTickers()), venueWireText(await door.markets()));
    repliesMs += performance.now() - asked;
    digest.update(JSON.stringify(encodeVenueWire([tickers, listed])));
    for (const text of texts) digest.update(text);
  }
  return { ms: cpuMs, repliesMs, kbPerTick: bytes / TICKS / 1024, sha256: digest.digest('hex') };
}

await once(); // warm
for (let run = 1; run <= RUNS; run++) {
  const { ms, repliesMs, kbPerTick, sha256 } = await once();
  console.log(
    `run ${run}: ${ms.toFixed(1)} ms for ${TICKS} ticks, ${kbPerTick.toFixed(0)} KB a tick; ${READERS} readers a tick with their texts ${repliesMs.toFixed(0)} ms; sha256 ${sha256}`,
  );
}
