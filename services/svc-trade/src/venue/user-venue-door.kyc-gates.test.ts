import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import type { StepUpCheck } from '@intafaced/contracts';
import { KYC_CAPABILITIES } from '@intafaced/contracts/identity-kyc-capabilities';
import { parseAmount } from '@intafaced/ledger-client/money';
import type { PlaceUserOrderIntent, PreparedVenueAction, VenueSignature } from '@intafaced/venue-contracts';
import { seedTestVenue, startTestVenueServer, type TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import { HttpUserVenue } from './http-user-venue.js';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { UserVenueDoor } from './user-venue-door.js';
import { MemoryKycGatesRead, createIdentityKycGatesRead } from './kyc-gates.js';

// While compliance switched `trade_crypto` off (inactive), or while `trade_crypto` is not active, or while
// `kyc.gates.read` cannot be read, UserVenueDoor prepares and sends no exposure-adding order. Cancels and
// reduce-only orders still go so funds are never stranded.

const a = parseAmount;
const USER = '11111111-1111-4111-8111-111111116536';
const principal = {
  sub: USER,
  userId: USER,
  sid: '33333333-3333-4333-8333-333333336536',
  scopes: ['trade:read', 'trade:write'],
  tier: 'basic',
  mfa: false,
  expiresAt: new Date(Date.now() + 600_000),
} as Principal;

const key = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade I-kyc-compliance-07 gates')));
const owner = key.address.toLowerCase();
const signer = { role: 'owner' as const, address: owner };
async function sign(prepared: PreparedVenueAction): Promise<VenueSignature> {
  const t = prepared.typedData as TestVenueTypedData;
  const signature = await key.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
  return { digest: prepared.digest, signature, signedBy: owner };
}
const noStepUp: StepUpCheck = { require: async () => ({ stepUpEventId: 'unused', consumedAt: null, replayed: false }) };
const order = (over: Partial<PlaceUserOrderIntent> = {}): PlaceUserOrderIntent =>
  ({
    kind: 'place_order',
    symbol: 'BTC-USDC',
    side: 'buy',
    type: 'limit',
    amount: a('0.01'),
    price: a('30000'),
    timeInForce: 'GTC',
    reduceOnly: false,
    builderFee: null,
    ...over,
  }) as PlaceUserOrderIntent;

describe('UserVenueDoor enforces kyc.gates.read trade_crypto capability', () => {
  let server: http.Server;
  let sim: TestVenueSimulator;
  let url: string;
  let n = 0;

  beforeAll(async () => {
    ({ server, sim, url } = await startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', chainId: 84532 }));
    await seedTestVenue(sim);
    sim.deposit({ venueId: sim.venue.id, owner, subAccount: null }, 'USDC', a('100000'), 'deposit:test:6536');
  });
  afterAll(
    () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  );

  const openOnVenue = async () => (await sim.openOrders({ venueId: sim.venue.id, owner, subAccount: null })).value.length;

  function door(kycGates: MemoryKycGatesRead, store = new InMemoryPreparedActionStore()): UserVenueDoor {
    return new UserVenueDoor({
      connect: () => HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 }) as never,
      appEnv: 'test',
      store,
      stepUp: noStepUp,
      builder: null,
      now: () => new Date(),
      listings: new StoreVenueRoutingGate(listedTestStore(['BTC-USDC'])),
      ordersPageMax: 50,
      slippageCapBps: null,
      closeSlippageBps: 1000,
      kycGates,
    });
  }
  const keyed = () => `order:${owner}:btc-usdc:g${++n}`;

  it('places a new order while trade_crypto is active', async () => {
    const d = door(new MemoryKycGatesRead());
    const before = await openOnVenue();
    const prepared = await d.prepare(principal, { owner, signer, intent: { ...order(), clientOrderKey: keyed() } });
    const sent = await d.submit(principal, prepared.actionKey, await sign(prepared.prepared));
    expect(sent.outcome).toMatchObject({ definite: true, accepted: true });
    expect(await openOnVenue()).toBe(before + 1);
  });

  it('refuses a new order with trade.capability_inactive when trade_crypto is switched off', async () => {
    const gates = new MemoryKycGatesRead();
    gates.setState(USER, 'trade_crypto', 'inactive');
    const store = new InMemoryPreparedActionStore();
    const d = door(gates, store);
    const before = await openOnVenue();
    const clientOrderKey = keyed();
    await expect(d.prepare(principal, { owner, signer, intent: { ...order(), clientOrderKey } })).rejects.toMatchObject({
      code: 'trade.capability_inactive',
      status: 403,
    });
    expect(await store.find(USER, clientOrderKey)).toBeNull();
    expect(await openOnVenue()).toBe(before);
  });

  it('refuses a new order with trade.capability_required when trade_crypto is unrequested or pending', async () => {
    for (const state of ['unrequested', 'pending'] as const) {
      const gates = new MemoryKycGatesRead();
      gates.setState(USER, 'trade_crypto', state);
      const d = door(gates);
      await expect(d.prepare(principal, { owner, signer, intent: { ...order(), clientOrderKey: keyed() } })).rejects.toMatchObject({
        code: 'trade.capability_required',
        status: 403,
      });
    }
  });

  it('fails closed with trade.kyc_gates_unavailable when kyc.gates.read fails', async () => {
    const gates = new MemoryKycGatesRead();
    gates.down = true;
    const d = door(gates);
    await expect(d.prepare(principal, { owner, signer, intent: { ...order(), clientOrderKey: keyed() } })).rejects.toMatchObject({
      code: 'trade.kyc_gates_unavailable',
      status: 503,
    });
  });

  it('refuses a previously prepared order at first submit if trade_crypto was switched off in between', async () => {
    const gates = new MemoryKycGatesRead();
    const d = door(gates);
    const before = await openOnVenue();
    const prepared = await d.prepare(principal, { owner, signer, intent: { ...order(), clientOrderKey: keyed() } });
    gates.setState(USER, 'trade_crypto', 'inactive');
    await expect(d.submit(principal, prepared.actionKey, await sign(prepared.prepared))).rejects.toMatchObject({
      code: 'trade.capability_inactive',
      status: 403,
    });
    expect(await openOnVenue()).toBe(before);
  });

  it('keeps cancels open when trade_crypto is switched off so funds are never stranded', async () => {
    const gates = new MemoryKycGatesRead();
    const d = door(gates);
    const clientOrderKey = keyed();
    const placed = await d.prepare(principal, { owner, signer, intent: { ...order(), clientOrderKey } });
    await d.submit(principal, placed.actionKey, await sign(placed.prepared));
    gates.setState(USER, 'trade_crypto', 'inactive');
    const cancel = await d.prepare(principal, {
      owner,
      signer,
      intent: { kind: 'cancel_order', symbol: 'BTC-USDC', clientOrderKey },
    });
    const sent = await d.submit(principal, cancel.actionKey, await sign(cancel.prepared));
    expect(sent.outcome).toMatchObject({ definite: true, accepted: true });
  });
});

describe('createIdentityKycGatesRead client', () => {
  const ID = '11111111-1111-4111-8111-111111116537';
  const reading = (answer: (url: string) => Response) =>
    createIdentityKycGatesRead({
      baseUrl: 'http://identity.test/',
      internalSecret: 'a-kyc-gates-read-test-secret-32chars',
      fetchFn: (async (input: string | URL | Request) => answer(String(input))) as typeof fetch,
    });
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const validPayload = (userId: string) => ({
    result: {
      data: {
        userId,
        mapped: true,
        capabilities: KYC_CAPABILITIES.map((capability) => ({
          capability,
          state: capability === 'trade_crypto' ? 'inactive' : 'active',
          grantedAt: 'basic',
          reasonCode: capability === 'trade_crypto' ? 'compliance_hold' : null,
          reasonText: null,
          changedAt: null,
        })),
      },
    },
  });

  it('calls /trpc/kyc.gates.read and parses the contract output', async () => {
    const asked: string[] = [];
    const client = reading((url) => {
      asked.push(url);
      return json(validPayload(ID));
    });
    const out = await client.read(ID);
    expect(out.userId).toBe(ID);
    expect(out.capabilities.find((c) => c.capability === 'trade_crypto')?.state).toBe('inactive');
    expect(asked[0]).toContain('/trpc/kyc.gates.read?input=');
  });

  it('fails closed on HTTP errors, wrong userId, bad contract shape, or network errors', async () => {
    await expect(reading(() => json({ error: 'not found' }, 404)).read(ID)).rejects.toMatchObject({ name: 'KycGatesUnavailable' });
    await expect(reading(() => json(validPayload('22222222-2222-4222-8222-222222222222'))).read(ID)).rejects.toMatchObject({
      name: 'KycGatesUnavailable',
    });
    await expect(reading(() => json({ result: { data: { userId: ID } } })).read(ID)).rejects.toMatchObject({
      name: 'KycGatesUnavailable',
    });
    await expect(
      reading(() => {
        throw new Error('TEST: down');
      }).read(ID),
    ).rejects.toMatchObject({ name: 'KycGatesUnavailable' });
  });
});
