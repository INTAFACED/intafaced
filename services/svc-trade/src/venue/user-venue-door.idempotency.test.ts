import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it, vi, beforeEach } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import type { StepUpCheck } from '@intafaced/contracts';
import { parseAmount } from '@intafaced/ledger-client/money';
import { encodeVenueWire, type PlaceUserOrderIntent, type PreparedVenueAction } from '@intafaced/venue-contracts';
import { answerTestVenue, startTestVenueServer, type TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import { HttpUserVenue } from './http-user-venue.js';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { UserVenueDoor } from './user-venue-door.js';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
let testNowMs = TEST_NOW_MS;
const nextNow = () => {
  testNowMs += 1_000;
  vi.setSystemTime(testNowMs);
  return new Date(testNowMs);
};
beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(testNowMs);
});
beforeEach(() => {
  testNowMs += 60_000;
  vi.setSystemTime(testNowMs);
});
afterAll(() => {
  vi.useRealTimers();
});

const a = parseAmount;
const USER = '11111111-1111-4111-8111-1111111111d5';
const principal = {
  sub: USER,
  userId: USER,
  sid: '33333333-3333-4333-8333-3333333333d5',
  scopes: ['trade:read', 'trade:write'],
  tier: 'basic',
  mfa: false,
  expiresAt: new Date(TEST_NOW_MS + 24 * 3_600_000),
} as Principal;

const key = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade J-developer-05')));
const owner = key.address.toLowerCase();
const signer = { role: 'owner' as const, address: owner };
async function sign(prepared: PreparedVenueAction) {
  const t = prepared.typedData as TestVenueTypedData;
  const signature = await key.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
  return { digest: prepared.digest, signature, signedBy: owner };
}

const noStepUp: StepUpCheck = {
  async require() {
    return { stepUpEventId: 'unused', consumedAt: null, replayed: false };
  },
};

const buy = (amount = '0.01'): PlaceUserOrderIntent =>
  ({
    kind: 'place_order',
    symbol: 'BTC-USDC',
    side: 'buy',
    type: 'limit',
    amount: a(amount),
    price: a('30000'),
    timeInForce: 'GTC',
    reduceOnly: false,
    builderFee: null,
  }) as PlaceUserOrderIntent;

describe('UserVenueDoor: an order over the API with an Idempotency-Key (J-developer-05)', () => {
  let server: http.Server;
  let sim: TestVenueSimulator;
  let url: string;

  beforeAll(async () => {
    ({ server, sim, url } = await startTestVenueServer({
      host: '127.0.0.1',
      port: 0,
      appEnv: 'test',
      chainId: 84532,
      mergesSameId: false,
    }));
    const { seedTestVenue } = await import('@intafaced/venue-sim');
    await seedTestVenue(sim);
    sim.deposit({ venueId: sim.venue.id, owner, subAccount: null }, 'USDC', a('100000'), 'deposit:test:dev05');
  });
  afterAll(
    () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  );

  const switches = async (body: Record<string, unknown>) => {
    const [status] = await answerTestVenue(sim, 'POST', '/test/account-switches', JSON.stringify(encodeVenueWire({ owner, ...body })));
    expect(status).toBe(200);
  };

  function door(ordersPageMax: number | null = 50) {
    const store = new InMemoryPreparedActionStore();
    return {
      store,
      d: new UserVenueDoor({
        connect: () => HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 }),
        appEnv: 'test',
        store,
        stepUp: noStepUp,
        builder: null,
        now: nextNow,
        listings: new StoreVenueRoutingGate(listedTestStore(['BTC-USDC'])),
        ordersPageMax,
        slippageCapBps: null,
        closeSlippageBps: 1000,
      }),
    };
  }

  const openWithId = async (cloid: string) =>
    (await sim.openOrders({ venueId: sim.venue.id, owner, subAccount: null })).value.filter((o) => o.venueClientOrderId === cloid);

  it('the same key with a changed quantity is idempotency.conflict, and nothing new reaches the venue', async () => {
    const { d } = door();
    const header = 'bot-1:order:0002';
    const prepared = await d.prepare(principal, { owner, signer, intent: buy('0.01'), idempotencyKey: header });
    await d.submit(principal, prepared.actionKey, await sign(prepared.prepared));
    await expect(d.prepare(principal, { owner, signer, intent: buy('0.02'), idempotencyKey: header })).rejects.toMatchObject({
      code: 'idempotency.conflict',
      status: 409,
    });
    expect(await openWithId(prepared.prepared.venueClientOrderId!)).toHaveLength(1);
  });

  it('a second request with the key while the first is still sending gets idempotency.in_progress', async () => {
    const { d } = door();
    const prepared = await d.prepare(principal, { owner, signer, intent: buy(), idempotencyKey: 'bot-1:order:0003' });
    const signature = await sign(prepared.prepared);
    await switches({ submitDelayMs: 600 });
    try {
      const first = d.submit(principal, prepared.actionKey, signature);
      await new Promise((r) => setTimeout(r, 100));
      await expect(d.submit(principal, prepared.actionKey, signature)).rejects.toMatchObject({
        code: 'idempotency.in_progress',
        status: 409,
      });
      expect((await first).outcome).toMatchObject({ definite: true, accepted: true });
    } finally {
      await switches({ submitDelayMs: 0 });
    }
    expect((await d.submit(principal, prepared.actionKey, signature)).replayed).toBe(true);
    expect(await openWithId(prepared.prepared.venueClientOrderId!)).toHaveLength(1);
  });
});
