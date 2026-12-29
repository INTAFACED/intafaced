import http from 'node:http';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { venueFundingHistorySchema, venueMarketStatesSchema, venueTickersReadSchema } from '@intafaced/contracts/trade-venue-door';
import { parseAmount } from '@intafaced/ledger-client/money';
import { encodeVenueWire, type UserVenueMarket } from '@intafaced/venue-contracts';
import { startTestVenueServer, type TestVenueSimulator } from '@intafaced/venue-sim';
import { HttpUserVenue } from './http-user-venue.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
import { UserVenueDoor } from './user-venue-door.js';

let server: http.Server;
let sim: TestVenueSimulator;
let url: string;
beforeAll(async () => {
  ({ server, sim, url } = await startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', chainId: 84532 }));
  const { seedTestVenue } = await import('@intafaced/venue-sim');
  await seedTestVenue(sim);
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

const GOLD = 'xyz:GOLD-PERP',
  AT = new Date('2026-12-27T08:00:00.000Z'),
  GOLD_CUT_OFF = new Date('2026-12-27T07:58:00.000Z');
/** The exchange with a second market on the same asset, whose name says whose market it is. TEST figures. */
const door = (limits: { slippageCapBps: number | null; closeSlippageBps: number | null }) =>
  new UserVenueDoor({
    connect: async () => {
      const venue = await HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 }),
        markets = venue.markets.bind(venue);
      return Object.assign(venue, {
        markets: async (account: Parameters<typeof markets>[0]) => {
          const read = await markets(account),
            btc = read.value.find((m) => m.symbol === 'BTC-PERP')!,
            gold: UserVenueMarket = { ...btc, symbol: GOLD, marginModes: ['isolated'] };
          return { ...read, value: [...read.value, gold] };
        },
        fundingHistory: async (symbol: string) => ({
          venueId: venue.venue.id,
          asOf: AT,
          reportedAt: AT,
          value: [{ fundingAt: AT, rate: parseAmount(symbol === GOLD ? '-0.00002' : '0.0000125') }],
        }),
        perpetualPrices: async () => ({
          venueId: venue.venue.id,
          asOf: AT,
          reportedAt: AT,
          value: [
            { symbol: 'BTC-PERP', markPrice: parseAmount('100000') },
            { symbol: GOLD, markPrice: parseAmount('4500'), pricesOf: GOLD_CUT_OFF },
          ],
        }),
      });
    },
    appEnv: 'test',
    store: new InMemoryPreparedActionStore(),
    stepUp: { require: async () => ({ stepUpEventId: 'test', consumedAt: null, replayed: false }) },
    builder: null,
    ...limits,
    now: () => AT,
    listings: new StoreVenueRoutingGate(listedTestStore(['BTC-PERP', GOLD])),
  });
/** As it leaves for anybody, read by the app's own contract. */
const sent = (answer: unknown): unknown => JSON.parse(JSON.stringify(encodeVenueWire(answer)));

// Catches: a page that works out an order for somebody without an account, and has to make up how far it may fill and how it may hold its margin.
it('the public list says how far an order may fill, null where nobody set it, and which margin a perpetual takes', async () => {
  const set = venueMarketStatesSchema.parse(sent(await door({ slippageCapBps: 150, closeSlippageBps: 1000 }).marketStates()));
  expect(set.value.limits).toEqual({ marketSlippageBps: 150, closeSlippageBps: 1000 });
  expect(set.value.markets.find((m) => m.symbol === GOLD)?.marginModes).toEqual(['isolated']);
  expect(set.value.markets.filter((m) => m.kind === 'spot').every((m) => m.marginModes === undefined)).toBe(true);
  const none = venueMarketStatesSchema.parse(sent(await door({ slippageCapBps: null, closeSlippageBps: null }).marketStates()));
  expect(none.value.limits).toEqual({ marketSlippageBps: null, closeSlippageBps: null });
});

// Catches: the funding of another market on the same asset, told as the one that was asked about.
it('past funding is told for the one market that was named, and refused for one that isn’t listed', async () => {
  const d = door({ slippageCapBps: null, closeSlippageBps: null }),
    gold = venueFundingHistorySchema.parse(sent(await d.fundingHistory({ symbol: GOLD }, AT)));
  expect([gold.symbol, gold.value.map((one) => one.rate)]).toEqual([GOLD, ['-0.00002']]);
  const btc = venueFundingHistorySchema.parse(sent(await d.fundingHistory({ base: 'btc' }, AT)));
  expect([btc.symbol, btc.value.map((one) => one.rate)]).toEqual(['BTC-PERP', ['0.0000125']]);
  await expect(d.fundingHistory({ symbol: 'NONE-PERP' }, AT)).rejects.toMatchObject({ refusal: { code: 'not_offered' } });
});

// Catches: the last price of a market that is cut off, passed on in the list of all prices as the price of now.
it('the public prices say of when the price of a market is that is cut off, and nothing about the others', async () => {
  const { value } = venueTickersReadSchema.parse(sent(await door({ slippageCapBps: null, closeSlippageBps: null }).publicTickers()));
  expect(value[GOLD]).toMatchObject({ mark: '4500', pricesOf: GOLD_CUT_OFF.toISOString() });
  expect(value['BTC-PERP']).toMatchObject({ mark: '100000' });
  expect(value['BTC-PERP']).not.toHaveProperty('pricesOf');
});
