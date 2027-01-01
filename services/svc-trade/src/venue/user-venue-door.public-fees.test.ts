import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it, afterEach, beforeEach, vi } from 'vitest';
import type { StepUpCheck } from '@intafaced/contracts';
import { venuePublicFeesSchema } from '@intafaced/contracts/trade-venue-door';
import { formatAmount, parseAmount } from '@intafaced/ledger-client/money';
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

/** What anybody reads of it, as the app takes it from the wire. */
const told = (read: unknown) =>
  venuePublicFeesSchema.parse(JSON.parse(JSON.stringify(read, (_, v: unknown) => (typeof v === 'bigint' ? formatAmount(v) : v)))).value;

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

  // Catches: a price of ours that the page for visitors leaves out or takes for another, and our fee address sent along with it.
  it('says our part of every kind of order, and none where we take none', async () => {
    const door = (builder: BuilderFeeValue | null) =>
      new UserVenueDoor({
        connect: () => HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 }),
        appEnv: 'test',
        store: new InMemoryPreparedActionStore(),
        stepUp: allowAll,
        builder,
        slippageCapBps: null,
        closeSlippageBps: 1000,
        now: () => new Date(TEST_NOW_MS),
        listings: new StoreVenueRoutingGate(listedTestStore(['BTC-PERP'])),
      });
    const ours = async (builder: BuilderFeeValue | null) => told(await door(builder).publicFees()).ours;
    expect(await ours({ ...BUILDER, saleFeeBps: null, waitingFeeBps: a('0.3') })).toEqual({
      feeBps: '0.5',
      saleFeeBps: null,
      waitingFeeBps: '0.3',
      mostFeeBps: '0.5',
    });
    expect(await ours(BUILDER)).toMatchObject({ saleFeeBps: '0.5', waitingFeeBps: '0.5' });
    expect(await ours(null)).toBeNull();
    expect((await door(BUILDER).publicFees()).value.ours).not.toHaveProperty('address');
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
});
