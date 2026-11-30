import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import type { StepUpCheck } from '@intafaced/contracts';
import { parseAmount } from '@intafaced/ledger-client/money';
import { encodeVenueWire, type PlaceUserOrderIntent } from '@intafaced/venue-contracts';
import { answerTestVenue, seedTestVenue, startTestVenueServer, type TestVenueSimulator } from '@intafaced/venue-sim';
import { HttpUserVenue } from './http-user-venue.js';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { UserVenueDoor } from './user-venue-door.js';

// J-cex-spot-14 #10: a market the venue publishes as a tokenized equity is shown with its class, but takes no order
// while no equity licence is named. The door refuses it by name before anything is prepared, stored or held; a token pair
// beside it with the same quote still takes an order. Against the TEST venue simulator over loopback.

const a = parseAmount;
const USER = '11111111-1111-4111-8111-1111111114aa';
const principal = {
  sub: USER,
  userId: USER,
  sid: '33333333-3333-4333-8333-3333333314aa',
  scopes: ['trade:read', 'trade:write'],
  tier: 'basic',
  mfa: false,
  expiresAt: new Date(Date.now() + 600_000),
} as Principal;

const owner = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade J-cex-spot-14 #10 equity'))).address.toLowerCase();
const signer = { role: 'owner' as const, address: owner };
const noStepUp: StepUpCheck = { require: async () => ({ stepUpEventId: 'unused', consumedAt: null, replayed: false }) };
const order = (symbol: string, clientOrderKey: string): PlaceUserOrderIntent =>
  ({
    kind: 'place_order',
    symbol,
    side: 'buy',
    type: 'limit',
    amount: a('1'),
    price: a('10'),
    timeInForce: 'GTC',
    reduceOnly: false,
    builderFee: null,
    clientOrderKey,
  }) as PlaceUserOrderIntent;

describe('UserVenueDoor takes no order on a tokenized equity while no licence is named', () => {
  let server: http.Server;
  let sim: TestVenueSimulator;
  let url: string;
  const store = new InMemoryPreparedActionStore();
  let door: UserVenueDoor;

  const add = async (symbol: string, base: string, assetClass?: 'equity') => {
    const body = { symbol, baseAsset: base, quoteAsset: 'USD', maxOrderQty: a('100'), maxOrderNotional: a('100000'), assetClass };
    const [status] = await answerTestVenue(sim, 'POST', '/test/market-add', JSON.stringify(encodeVenueWire(body)));
    expect(status).toBe(200);
  };

  beforeAll(async () => {
    ({ server, sim, url } = await startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', chainId: 84532 }));
    await seedTestVenue(sim);
    await add('T14EQ-USD', 'T14EQ', 'equity');
    await add('T14TK-USD', 'T14TK');
    sim.deposit({ venueId: sim.venue.id, owner, subAccount: null }, 'USD', a('100000'), 'deposit:test:14aa');
    door = new UserVenueDoor({
      connect: () => HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 }) as never,
      appEnv: 'test',
      store,
      stepUp: noStepUp,
      builder: null,
      now: () => new Date(),
      listings: new StoreVenueRoutingGate(listedTestStore(['T14EQ-USD', 'T14TK-USD'])),
      ordersPageMax: 50,
      slippageCapBps: null,
      closeSlippageBps: 1000,
    });
  });
  afterAll(
    () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  );

  it('shows the equity market with its class and quote', async () => {
    const states = (await door.marketStates()).value.markets;
    expect(states.find((m) => m.symbol === 'T14EQ-USD')).toMatchObject({ quoteAsset: 'USD', assetClass: 'equity' });
    expect(states.find((m) => m.symbol === 'T14TK-USD')).toMatchObject({ quoteAsset: 'USD', assetClass: null });
  });

  it('refuses an order on it by name at preview and prepare: nothing stored, nothing held', async () => {
    const clientOrderKey = `order:${owner}:t14eq-usd:1`;
    await expect(door.preview(principal, owner, order('T14EQ-USD', clientOrderKey))).rejects.toMatchObject({
      code: 'trade.equity_licence_unset',
      status: 422,
    });
    await expect(door.prepare(principal, { owner, signer, intent: order('T14EQ-USD', clientOrderKey) })).rejects.toMatchObject({
      code: 'trade.equity_licence_unset',
      status: 422,
    });
    expect(await store.find(USER, clientOrderKey)).toBeNull();
    expect((await sim.openOrders({ venueId: sim.venue.id, owner, subAccount: null })).value).toHaveLength(0);
  });

  it('still prepares an order on the token pair quoted in USD', async () => {
    const prepared = await door.prepare(principal, { owner, signer, intent: order('T14TK-USD', `order:${owner}:t14tk-usd:1`) });
    expect(prepared.actionKey).toBeTruthy();
  });
});
