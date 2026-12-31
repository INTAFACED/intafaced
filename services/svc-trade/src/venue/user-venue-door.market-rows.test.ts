import { expect, it } from 'vitest';
import type { MarketMaintenanceRead } from '@intafaced/contracts/market-maintenance';
import { partial } from '@intafaced/service-kit/testing';
import { parseAmount as a } from '@intafaced/ledger-client/money';
import { encodeVenueWire, lastingWire, venueWireText, type UserVenueMarket, type VenuePerpetualPrice } from '@intafaced/venue-contracts';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { UserVenueDoor } from './user-venue-door.js';
import { MemoryVenueListingStore, type VenueLimitVersion, type VenueListingVersion } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';

const START = Date.parse('2026-12-29T00:00:00.000Z');
const HOUR = 3_600_000;
const CLOSED_AT = new Date(START - HOUR);

const market = (base: string, kind: 'perpetual' | 'spot' = 'perpetual', over: object = {}): UserVenueMarket =>
  Object.freeze(
    partial<UserVenueMarket>({
      symbol: kind === 'spot' ? `${base}-USDC` : `${base}-PERP`,
      kind,
      baseAsset: base,
      quoteAsset: 'USDC',
      status: 'trading',
      tickSize: a('0.01'),
      lotSize: a('0.001'),
      mark: { known: true, value: a('100') },
      funding: { known: false },
      maxLeverageBps: null,
      marginModes: [],
      session: { known: false },
      feed: { known: false },
      ...over,
    }),
  );
const price = (base: string, over: Partial<VenuePerpetualPrice> = {}): VenuePerpetualPrice =>
  Object.freeze({
    symbol: `${base}-PERP`,
    markPrice: a('110'),
    indexPrice: a('109'),
    openPrice: a('100'),
    baseVolume: a('5'),
    volume: a('550'),
    ...over,
  });
const listing = (symbol: string, over: Partial<VenueListingVersion> = {}): VenueListingVersion => ({
  venueId: 'one',
  symbol,
  version: 1,
  change: 'listing',
  opensAt: new Date(START - HOUR),
  delistsAt: null,
  routing: 'show',
  approvalId: symbol,
  proposerId: 'TEST',
  approverId: 'TEST',
  executorId: 'TEST',
  reason: 'TEST',
  recordedAt: new Date(START),
  ...over,
});

/** A venue whose answers stand until the test puts others in their place, as the real adapter's do. TEST figures. */
function setUp() {
  const world = {
    now: START,
    venue: { id: 'one', displayName: 'TEST one', environment: 'test' },
    markets: lastingWire([market('ETH'), market('BTC'), market('SOL', 'spot')]),
    prices: lastingWire([price('ETH'), price('BTC')]),
    spots: lastingWire([{ symbol: 'SOL-USDC', bid: a('9'), ask: a('11'), newest: null }]),
    days: lastingWire([{ symbol: 'SOL-USDC', openPrice: a('9'), volume: a('100') }]),
    listings: ['ETH-PERP', 'BTC-PERP', 'SOL-USDC'].map((symbol) => listing(symbol)) as readonly VenueListingVersion[],
    limits: [] as readonly VenueLimitVersion[],
    board: { windows: [] } as MarketMaintenanceRead | null,
    close: { at: CLOSED_AT.toISOString(), price: '90' as string | null },
  };
  const read = <T>(value: T) => ({ venueId: world.venue.id, value, asOf: new Date(world.now), reportedAt: new Date(world.now) });
  const store = Object.assign(new MemoryVenueListingStore(), {
    latestListings: async () => world.listings,
    latestLimitsBySymbol: async () => world.limits,
  });
  const door = new UserVenueDoor({
    connect: async () =>
      ({
        get venue() {
          return world.venue;
        },
        markets: async () => read(world.markets),
        perpetualPrices: async () => read(world.prices),
        spotNow: async () => read(world.spots),
        spotDays: async () => read(world.days),
      }) as never,
    appEnv: 'test',
    store: new InMemoryPreparedActionStore(),
    stepUp: { require: async () => ({ stepUpEventId: 'test', consumedAt: null, replayed: false }) },
    builder: null,
    slippageCapBps: null,
    closeSlippageBps: null,
    now: () => new Date(world.now),
    listings: new StoreVenueRoutingGate(store),
    maintenanceBoard: async () => world.board,
    sinceClose: () => ({ ...world.close }),
  });
  const look = async () => {
    const [tickers, markets, states] = [await door.publicTickers(), await door.markets(), await door.marketStates()];
    // What a person is sent is always what a plain reading of the answer gives.
    for (const answer of [tickers, markets, states]) expect(venueWireText(answer)).toBe(JSON.stringify(encodeVenueWire(answer)));
    return { tickers: tickers.value, markets: markets.value, states: states.value, asOf: tickers.asOf };
  };
  return { world, look };
}
const found = <T extends { symbol: string }>(rows: readonly T[], symbol: string): T => rows.find((m) => m.symbol === symbol)!;

// Catches: the whole list made and written again for everybody who asks, though nothing in it moved.
it('gives the very same lists while nothing changed, with the time of the newest reading', async () => {
  const { world, look } = setUp();
  const first = await look();
  world.now += 1000;
  const second = await look();
  expect(second.tickers).toBe(first.tickers);
  expect(second.markets).toBe(first.markets);
  expect(second.states).toBe(first.states);
  expect(second.asOf.getTime()).toBe(START + 1000);
  expect(second.markets.map((m) => m.symbol)).toEqual(['BTC-PERP', 'ETH-PERP', 'SOL-USDC']);
});

// Catches: an old price or volume shown after the venue gave a new one.
it.each([
  ['mark', { markPrice: a('120') }, { mark: '120', change: '20', changePct: '0.2' }],
  ['index', { indexPrice: a('111') }, { index: '111' }],
  ['open price', { openPrice: a('55') }, { open: '55', change: '55', changePct: '1' }],
  ['base volume', { baseVolume: a('6') }, { baseVolume: '6' }],
  ['volume', { volume: a('660') }, { quoteVolume: '660' }],
  ['time of a price that is cut off', { pricesOf: CLOSED_AT }, { pricesOf: CLOSED_AT.toISOString() }],
] as const)('a new %s is told at once, and the other rows stay as they were', async (_what, over, shown) => {
  const { world, look } = setUp();
  const before = await look();
  world.prices = lastingWire([price('ETH', over), world.prices[1]!]);
  const after = await look();
  expect(after.tickers['ETH-PERP']).toEqual({ ...before.tickers['ETH-PERP'], ...shown });
  expect(after.tickers['BTC-PERP']).toBe(before.tickers['BTC-PERP']);
  expect(after.tickers['SOL-USDC']).toBe(before.tickers['SOL-USDC']);
});

it('new best prices and a new day of a coin are told at once', async () => {
  const { world, look } = setUp();
  await look();
  world.spots = lastingWire([{ ...world.spots[0]!, bid: a('10') }]);
  expect((await look()).tickers['SOL-USDC']).toMatchObject({ bid: '10', spread: '1' });
  world.days = lastingWire([{ ...world.days[0]!, volume: a('101') }]);
  expect((await look()).tickers['SOL-USDC']).toMatchObject({ bid: '10', quoteVolume: '101' });
});

it('the price at the last close is told as soon as it is known, and a new close at once', async () => {
  const { world, look } = setUp();
  const session = (lastCloseAt: Date) => ({ session: { known: true, value: { state: 'closed', schedule: { lastCloseAt } } } });
  world.markets = lastingWire([market('ETH', 'perpetual', session(CLOSED_AT)), ...world.markets.slice(1)]);
  world.close = { at: CLOSED_AT.toISOString(), price: null };
  const before = await look();
  expect(before.tickers['ETH-PERP']!.sinceClose).toEqual(world.close);
  expect((await look()).tickers).toBe(before.tickers);
  world.close = { ...world.close, price: '95' };
  expect((await look()).tickers['ETH-PERP']!.sinceClose).toEqual(world.close);
  world.close = { at: new Date(START).toISOString(), price: '96' };
  world.markets = lastingWire([market('ETH', 'perpetual', session(new Date(START))), ...world.markets.slice(1)]);
  const after = await look();
  expect(after.tickers['ETH-PERP']!.sinceClose).toEqual(world.close);
  expect(found(after.states.markets, 'ETH-PERP').session).toMatchObject({ value: { schedule: { lastCloseAt: new Date(START) } } });
});

// Catches: a market that still takes orders on the page after it was stopped, delisted or limited.
it('a change of a listing or a limit, and a market that opens or ends by the clock, are told at once', async () => {
  const { world, look } = setUp();
  const first = await look();
  world.listings = [listing('ETH-PERP', { version: 2, routing: 'close_only' }), ...world.listings.slice(1)];
  const stopped = await look();
  expect(found(stopped.markets, 'ETH-PERP').listing.routing).toBe('close_only');
  expect(found(stopped.states.markets, 'ETH-PERP').listing.routing).toBe('close_only');
  expect(found(stopped.markets, 'BTC-PERP')).toBe(found(first.markets, 'BTC-PERP'));

  world.limits = [{ symbol: 'ETH-PERP', maxOrderQty: a('5'), maxOrderNotional: a('500') } as VenueLimitVersion];
  expect(found((await look()).markets, 'ETH-PERP').listing.maxOrderQty).toBe(a('5'));

  world.listings = [
    listing('ETH-PERP', { opensAt: new Date(START + 1000) }),
    listing('BTC-PERP', { delistsAt: new Date(START + 2000) }),
    listing('SOL-USDC'),
  ];
  const turns = async (ms: number) => {
    world.now = START + ms;
    const { markets } = await look();
    return [found(markets, 'ETH-PERP').listing.open, found(markets, 'BTC-PERP').listing.delisted];
  };
  expect(await turns(999)).toEqual([false, false]);
  expect(await turns(1000)).toEqual([true, false]);
  expect(await turns(1999)).toEqual([true, false]);
  expect(await turns(2000)).toEqual([true, true]);
  expect(await turns(500)).toEqual([false, false]);

  world.listings = world.listings.slice(1);
  const gone = await look();
  expect(gone.markets.map((m) => m.symbol)).not.toContain('ETH-PERP');
  expect(gone.tickers).not.toHaveProperty('ETH-PERP');
});

it('planned maintenance is told at once when it is announced, begins, changes and ends, and so is not knowing', async () => {
  const { world, look } = setUp();
  const told = async () => found((await look()).states.markets, 'ETH-PERP').upcomingMaintenance;
  const planned = (title: string): MarketMaintenanceRead => ({
    windows: [
      {
        id: '11111111-1111-4111-8111-111111111111',
        title,
        markets: ['market-eth-perp'],
        startsAt: new Date(START + 1000).toISOString(),
        endsAt: new Date(START + 2000).toISOString(),
      },
    ],
  });
  expect(await told()).toEqual({ status: 'none' });
  world.board = null;
  expect(await told()).toEqual({ status: 'unavailable' });
  world.board = planned('TEST work');
  expect(await told()).toMatchObject({ status: 'scheduled', title: 'TEST work' });
  world.board = planned('TEST more work');
  expect(await told()).toMatchObject({ status: 'scheduled', title: 'TEST more work' });
  world.now = START + 1000;
  expect(await told()).toMatchObject({ status: 'in_progress' });
  world.now = START + 2000;
  expect(await told()).toEqual({ status: 'none' });
});

it('another venue, a changed market and a list that is changed in place are told at once', async () => {
  const { world, look } = setUp();
  await look();
  world.venue = { ...world.venue, displayName: 'TEST two' };
  expect((await look()).states.venue.displayName).toBe('TEST two');
  world.markets = lastingWire([market('ETH', 'perpetual', { status: 'halted' }), ...world.markets.slice(1)]);
  expect(found((await look()).states.markets, 'ETH-PERP').status).toBe('halted');
  const open = [...world.markets];
  world.markets = open;
  await look();
  open[0] = market('ETH');
  expect(found((await look()).markets, 'ETH-PERP').status).toBe('trading');
  const prices = [...world.prices];
  world.prices = prices;
  await look();
  prices[0] = price('ETH', { markPrice: a('130') });
  expect((await look()).tickers['ETH-PERP']!.mark).toBe('130');
});
