import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it, afterEach, beforeEach, vi } from 'vitest';
import type { StepUpCheck } from '@intafaced/contracts';
import { parseAmount } from '@intafaced/ledger-client/money';
import type { UserVenueMarket } from '@intafaced/venue-contracts';
import { startTestVenueServer, type TestVenueSimulator } from '@intafaced/venue-sim';
import { HttpUserVenue } from './http-user-venue.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
import { UserVenueDoor, type BuilderFeeValue } from './user-venue-door.js';
const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const a = parseAmount;
const BUILDER: BuilderFeeValue = { address: '0x00000000000000000000000000000000000000b1', feeBps: a('0.5') };
const allowAll: StepUpCheck = {
  async require() {
    return { stepUpEventId: 'test', consumedAt: null, replayed: false };
  },
};

describe('UserVenueDoor.publicFees (J-cex-spot-10 #2)', () => {
  let server: http.Server;
  let sim: TestVenueSimulator;
  let url: string;

  beforeAll(async () => {
    ({ server, sim, url } = await startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', chainId: 84532 }));
    const { seedTestVenue } = await import('@intafaced/venue-sim');
    await seedTestVenue(sim);
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  it('prices a market the venue listed after the door last read its markets', async () => {
    const d = new UserVenueDoor({
      connect: () => HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 }),
      appEnv: 'test',
      store: new InMemoryPreparedActionStore(),
      stepUp: allowAll,
      builder: BUILDER,
      slippageCapBps: null,
      closeSlippageBps: 1000,
      now: () => new Date(TEST_NOW_MS),
      listings: new StoreVenueRoutingGate(listedTestStore(['BTC-USDC', 'TFEE-USDC'])),
    });
    expect(await d.builderFeeFor('BTC-USDC', 'sell')).toEqual({ carries: true, feeBps: BUILDER.feeBps });
    sim.addMarket({
      symbol: 'TFEE-USDC',
      kind: 'spot',
      baseAsset: 'TFEE',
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
    const fees = await d.publicFees();
    expect(fees.value.markets.map((m) => m.symbol).sort()).toEqual(['BTC-USDC', 'TFEE-USDC']);
    expect(fees.value.markets.find((m) => m.symbol === 'TFEE-USDC')).toMatchObject({
      kind: 'spot',
      makerFeeBps: { known: false },
      takerFeeBps: { known: false },
      builderFeeBps: { known: true, value: BUILDER.feeBps },
    });
  });

  it('a venue that charges by tier shows each market at its first tier; one whose markets carry rates keeps a blank one blank', async () => {
    const door = (byTier: boolean) =>
      new UserVenueDoor({
        connect: async () => {
          const venue = await HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 });
          const feeStatus = venue.feeStatus!.bind(venue);
          return Object.assign(venue, {
            feeStatus: async (account: Parameters<typeof feeStatus>[0]) => {
              const read = await feeStatus(account);
              return byTier ? { ...read, value: { ...read.value, ratesByTier: true } } : read;
            },
          });
        },
        appEnv: 'test',
        store: new InMemoryPreparedActionStore(),
        stepUp: allowAll,
        builder: BUILDER,
        slippageCapBps: null,
        closeSlippageBps: 1000,
        now: () => new Date(TEST_NOW_MS),
        listings: new StoreVenueRoutingGate(listedTestStore(['TFEE-USDC'])),
      });
    const first = (await door(true).publicFees()).value.schedule.tiers![0]!;
    expect((await door(true).publicFees()).value.markets.find((m) => m.symbol === 'TFEE-USDC')).toMatchObject({
      makerFeeBps: first.spot.makerFeeBps,
      takerFeeBps: first.spot.takerFeeBps,
    });
    expect(first.spot.makerFeeBps.known).toBe(true);
    expect((await door(false).publicFees()).value.markets.find((m) => m.symbol === 'TFEE-USDC')).toMatchObject({
      makerFeeBps: { known: false },
      takerFeeBps: { known: false },
    });
  });

  // Catches: the fees page and the calculator showing the first tier's crypto rate on a stock or a metal (#16590).
  it('a perpetual with terms of its own shows the first tier times those terms, and one whose terms are not known shows no rate', async () => {
    const priced = async (feeTerms: UserVenueMarket['feeTerms']) => {
      const d = new UserVenueDoor({
        connect: async () => {
          const venue = await HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 });
          const [feeStatus, markets] = [venue.feeStatus!.bind(venue), venue.markets.bind(venue)];
          return Object.assign(venue, {
            feeStatus: async (account: Parameters<typeof feeStatus>[0]) => {
              const read = await feeStatus(account);
              const rate = (v: string) => ({ known: true, value: a(v) }) as const;
              const perpetual = { makerFeeBps: rate('1.5'), takerFeeBps: rate('4.5') };
              const tiers = [{ ...read.value.schedule.tiers![0]!, perpetual }];
              return { ...read, value: { ...read.value, ratesByTier: true, schedule: { ...read.value.schedule, tiers } } };
            },
            markets: async (account: Parameters<typeof markets>[0]) => {
              const read = await markets(account);
              const none = { known: false } as const;
              return { ...read, value: read.value.map((m) => ({ ...m, makerFeeBps: none, takerFeeBps: none, feeTerms })) };
            },
          });
        },
        appEnv: 'test',
        store: new InMemoryPreparedActionStore(),
        stepUp: allowAll,
        builder: BUILDER,
        slippageCapBps: null,
        closeSlippageBps: 1000,
        now: () => new Date(TEST_NOW_MS),
        listings: new StoreVenueRoutingGate(listedTestStore(['BTC-PERP'])),
      });
      return (await d.publicFees()).value.markets.find((m) => m.symbol === 'BTC-PERP');
    };
    expect(await priced({ known: true, value: { feeTimes: a('0.2'), rebateTimes: a('0.1') } })).toMatchObject({
      makerFeeBps: { known: true, value: a('0.3') },
      takerFeeBps: { known: true, value: a('0.9') },
    });
    expect(await priced({ known: false })).toMatchObject({ makerFeeBps: { known: false }, takerFeeBps: { known: false } });
  });

  it('lists what a USDC withdrawal to the wallet costs, as the venue publishes it, beside the trading fees', async () => {
    const d = new UserVenueDoor({
      connect: () => HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 }),
      appEnv: 'test',
      store: new InMemoryPreparedActionStore(),
      stepUp: allowAll,
      builder: BUILDER,
      slippageCapBps: null,
      closeSlippageBps: 1000,
      now: () => new Date(TEST_NOW_MS),
      listings: new StoreVenueRoutingGate(listedTestStore(['BTC-USDC'])),
    });
    sim.switches.withdrawalFee = { known: true, value: a('1') };
    sim.switches.networkFee = { known: false };
    sim.switches.withdrawalArrivalSeconds = 240;
    expect((await d.publicFees()).value.withdrawal).toEqual({
      asset: 'USDC',
      fee: { known: true, value: a('1') },
      networkFee: { known: false },
      arrivalSeconds: 240,
    });
  });
});
