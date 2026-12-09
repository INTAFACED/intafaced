import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { StepUpCheck } from '@intafaced/contracts';
import { parseAmount } from '@intafaced/ledger-client/money';
import { seedTestVenue, startTestVenueServer, type TestVenueSimulator } from '@intafaced/venue-sim';
import { HttpUserVenue } from './http-user-venue.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
import { UserVenueDoor } from './user-venue-door.js';

// J-cex-spot-14 #11: with one ticker subscriber open, svc-ws reads the door's
// public tickers every second (WS_TICKER_POLL_MS), and each read fanned out to every listed spot market on the venue.
// By the journey's last step the strict TEST venue lists about twenty spot markets, so one minute of that polling spent
// the app's whole per-minute weight and the desk's next market read answered "TEST venue simulator: /markets: HTTP 429".
const a = parseAmount;
const allowAll: StepUpCheck = {
  async require() {
    return { stepUpEventId: 'test', consumedAt: null, replayed: false };
  },
};
/** TEST: the fresh spot markets J-cex-spot-14 lists before its step #11. */
const FRESH_MARKETS = 15;

describe('UserVenueDoor.publicTickers weight (J-cex-spot-14 #11)', () => {
  let server: http.Server;
  let sim: TestVenueSimulator;
  let url: string;
  let now = Date.UTC(2026, 11, 9, 3, 30, 0);

  beforeAll(async () => {
    ({ server, sim, url } = await startTestVenueServer({
      host: '127.0.0.1',
      port: 0,
      appEnv: 'test',
      chainId: 84532,
      clock: () => new Date(now),
      realVenue: { intents: {}, reads: [] },
    }));
    await seedTestVenue(sim);
    for (let i = 0; i < FRESH_MARKETS; i++) {
      sim.addMarket({
        symbol: `T14W${i}-USDC`,
        kind: 'spot',
        baseAsset: `T14W${i}`,
        quoteAsset: 'USDC',
        orderTypes: ['limit'],
        timeInForce: ['GTC', 'IOC'],
        marginModes: [],
        maxLeverageBps: null,
        tickSize: a('0.01'),
        lotSize: a('0.001'),
        makerFeeBps: { known: false },
        takerFeeBps: { known: false },
      });
    }
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  // Catches: a public tickers read that goes back to the venue on every caller's poll again, so svc-ws's 1 s ticker sweep spends the venue's per-minute weight and the desk's market read is refused HTTP 429; only a strict-venue run that counts a minute of request weight shows it, and types, lint and the other door tests each read once.
  it('a minute of svc-ws ticker polling leaves the app weight for the desk to load its market', async () => {
    const venue = await HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 });
    const symbols = (await venue.markets(null)).value.map((m) => m.symbol);
    const door = new UserVenueDoor({
      connect: async () => venue,
      appEnv: 'test',
      store: new InMemoryPreparedActionStore(),
      stepUp: allowAll,
      builder: null,
      slippageCapBps: null,
      closeSlippageBps: 1000,
      now: () => new Date(now),
      listings: new StoreVenueRoutingGate(listedTestStore(symbols)),
    });
    // A fresh minute on the venue's clock, then one sweep a second, as svc-ws polls while a ticker subscriber is open.
    now = Date.UTC(2026, 11, 9, 3, 31, 0);
    for (let second = 0; second < 59; second++) {
      await door.publicTickers();
      now += 1_000;
    }
    // The desk opening a market in that same minute reads the venue's markets.
    await expect(door.markets()).resolves.toMatchObject({ value: expect.any(Array) });
  });
});
