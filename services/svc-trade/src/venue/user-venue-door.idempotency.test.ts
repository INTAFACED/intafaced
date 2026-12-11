import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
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

const a = parseAmount;
const USER = '11111111-1111-4111-8111-1111111111d5';
const principal = {
  sub: USER,
  userId: USER,
  sid: '33333333-3333-4333-8333-3333333333d5',
  scopes: ['trade:read', 'trade:write'],
  tier: 'basic',
  mfa: false,
  expiresAt: new Date(Date.now() + 600_000),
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
    ({ server, sim, url } = await startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', chainId: 84532 }));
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
        now: () => new Date(),
        listings: new StoreVenueRoutingGate(listedTestStore(['BTC-USDC'])),
        ordersPageMax,
        slippageCapBps: null,
        closeSlippageBps: 1000,
      }),
    };
  }

  const openWithId = async (cloid: string) =>
    (await sim.openOrders({ venueId: sim.venue.id, owner, subAccount: null })).value.filter((o) => o.venueClientOrderId === cloid);







  it('a finished order is read from the venue once; an open one on every list (#11264: an open desk polls every 2 s)', async () => {
    const store = new InMemoryPreparedActionStore();
    let sent = () => 0;
    const d = new UserVenueDoor({
      connect: async () => {
        const v = await HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 });
        const spy = vi.spyOn(v, 'orderByClientId');
        sent = () => spy.mock.calls.length;
        return v;
      },
      appEnv: 'test',
      store,
      stepUp: noStepUp,
      builder: null,
      now: () => new Date(),
      listings: new StoreVenueRoutingGate(listedTestStore(['BTC-USDC'])),
      ordersPageMax: 50,
      slippageCapBps: null,
      closeSlippageBps: 1000,
    });
    const viewer = {
      ...principal,
      userId: '11111111-1111-4111-8111-1111111111d6',
      sub: '11111111-1111-4111-8111-1111111111d6',
    } as Principal;
    const filled = await d.prepare(viewer, {
      owner,
      signer,
      intent: { ...buy(), price: a('100000'), timeInForce: 'IOC' } as PlaceUserOrderIntent,
      idempotencyKey: 'bot-2:done:1',
    });
    await d.submit(viewer, filled.actionKey, await sign(filled.prepared));
    const resting = await d.prepare(viewer, { owner, signer, intent: buy(), idempotencyKey: 'bot-2:open:1' });
    await d.submit(viewer, resting.actionKey, await sign(resting.prepared));

    const before = sent();
    const first = await d.orders(viewer, owner, undefined, undefined);
    expect(first.orders.map((o) => [o.actionKey, o.order?.status])).toEqual([
      [filled.actionKey, 'filled'],
      [resting.actionKey, 'open'],
    ]);
    expect(sent() - before).toBe(2);
    const second = await d.orders(viewer, owner, undefined, undefined);
    expect(sent() - before).toBe(3);
    expect(second.orders.map((o) => [o.actionKey, o.order?.status])).toEqual(first.orders.map((o) => [o.actionKey, o.order?.status]));
    expect(second.orders[0]).toEqual(first.orders[0]);
  });

});
