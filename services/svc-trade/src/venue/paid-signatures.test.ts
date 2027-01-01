import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it, afterEach, beforeEach, vi } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import { verifyServiceHeaders } from '@intafaced/contracts/service-auth';
import type { StepUpCheck } from '@intafaced/contracts';
import { parseAmount } from '@intafaced/ledger-client/money';
import type { PlaceUserOrderIntent } from '@intafaced/venue-contracts';
import { seedTestVenue, startTestVenueServer, type TestVenueSimulator } from '@intafaced/venue-sim';
import { HttpUserVenue } from './http-user-venue.js';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { UserVenueDoor, UserVenueDoorError } from './user-venue-door.js';
import { createPaidSignatureGate, type PaidSignatureGate } from './paid-signatures.js';
const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const a = parseAmount;
const USER = '11111111-1111-4111-8111-111111115670';
const principalOf = () =>
  ({
    sub: USER,
    userId: USER,
    sid: '33333333-3333-4333-8333-333333335670',
    scopes: ['trade:read', 'trade:write'],
    tier: 'basic',
    mfa: false,
    expiresAt: new Date(TEST_NOW_MS + 600_000),
  }) as Principal;
const key = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade #11567 paid signatures')));
const owner = key.address.toLowerCase();
const noStepUp: StepUpCheck = { require: async () => ({ stepUpEventId: 'unused', consumedAt: null, replayed: false }) };
const order = (clientOrderKey: string): PlaceUserOrderIntent =>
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
    clientOrderKey,
  }) as PlaceUserOrderIntent;

class CountingGate implements PaidSignatureGate {
  readonly asked: Array<{ address: string; key: string; typedData: unknown }> = [];
  constructor(readonly ceiling: number) {}
  async spend(_principal: Principal, address: string, { key, typedData }: { key: string; typedData: unknown }) {
    if (this.asked.length >= this.ceiling) throw new UserVenueDoorError('TEST: the month is spent', 'trade.paid_signatures_spent', 429);
    this.asked.push({ address, key, typedData });
  }
}

describe('the door spends a paid signature before each owner-signed prepare', () => {
  let server: http.Server;
  let sim: TestVenueSimulator;
  let url: string;
  beforeAll(async () => {
    ({ server, sim, url } = await startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', chainId: 84532 }));
    await seedTestVenue(sim);
    sim.deposit({ venueId: sim.venue.id, owner, subAccount: null }, 'USDC', a('100000'), 'deposit:test:11567');
  });
  afterAll(
    () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  );
  const door = (gate: PaidSignatureGate, store = new InMemoryPreparedActionStore()) =>
    new UserVenueDoor({
      connect: () => HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 }) as never,
      appEnv: 'test',
      store,
      stepUp: noStepUp,
      builder: null,
      now: () => new Date(TEST_NOW_MS),
      listings: new StoreVenueRoutingGate(listedTestStore(['BTC-USDC'])),
      ordersPageMax: 50,
      slippageCapBps: null,
      closeSlippageBps: 1000,
      paidSignatures: gate,
    });

  // Catches: a way out that is asked for by a name, while something else goes to the person to sign.
  it('counts an owner-signed prepare once, by the very thing the person then signs, and past the ceiling prepares and stores nothing', async () => {
    const gate = new CountingGate(1);
    const store = new InMemoryPreparedActionStore();
    const d = door(gate, store);
    const principal = principalOf();
    const first = `order:${owner}:btc-usdc:p1`;
    const made = await d.prepare(principal, { owner, signer: { role: 'owner', address: owner }, intent: order(first) });
    await d.prepare(principal, { owner, signer: { role: 'owner', address: owner }, intent: order(first) });
    expect(gate.asked).toEqual([{ address: owner, key: first, typedData: made.prepared.typedData }]);
    expect(made.prepared.typedData).toMatchObject({ primaryType: expect.any(String), message: expect.any(Object) });
    const second = `order:${owner}:btc-usdc:p2`;
    await expect(d.prepare(principal, { owner, signer: { role: 'owner', address: owner }, intent: order(second) })).rejects.toMatchObject({
      code: 'trade.paid_signatures_spent',
      status: 429,
    });
    expect(await store.find(USER, second)).toBeNull();
  });
});

describe('the gate over svc-protocol', () => {
  const INTERNAL = 'test-only-trade-paid-signatures-secret-32-chars';
  const answering = (status: number, body: unknown) => {
    const calls: Array<{ url: string; headers: Record<string, string>; body: string }> = [];
    const fetcher = (async (url: string, init: RequestInit) => {
      calls.push({ url, headers: init.headers as Record<string, string>, body: String(init.body) });
      return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;
    return { fetcher, calls };
  };
  const ADDRESS = '0x4444444444444444444444444444444444444444';
  const K = { key: 'k', typedData: {} };

  it('asks as authenticated svc-trade with userId in the body, and a counted answer lets the prepare go', async () => {
    const { fetcher, calls } = answering(200, { result: { data: { counted: true } } });
    const principal = principalOf();
    await createPaidSignatureGate('http://127.0.0.1:4019', INTERNAL, { s2s: undefined, fetcher }).spend(principal, ADDRESS, {
      key: 'order:1',
      typedData: { primaryType: 'T', message: { big: 2n ** 60n, text: 'x' } },
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('http://127.0.0.1:4019/trpc/embeddedWallet.spend');
    expect(
      verifyServiceHeaders(calls[0]!.headers, INTERNAL, {
        rawBody: { retained: true, bytes: Buffer.from(calls[0]!.body) },
        mode: 'require',
      }),
    ).toMatchObject({
      service: 'svc-trade',
      rejected: null,
    });
    expect(Object.keys(calls[0]!.headers).filter((h) => h.toLowerCase().startsWith('x-intafaced-principal'))).toEqual([]);
    expect(JSON.parse(calls[0]!.body)).toEqual({
      userId: USER,
      address: ADDRESS,
      actionKey: 'order:1',
      json: `{"primaryType":"T","message":{"big":"${2n ** 60n}","text":"x"}}`,
    });
  });

  it('a spent month is the typed error with svc-protocol’s plain words; an unreadable answer refuses', async () => {
    const words =
      "This month's 400 signatures at the beta's wallet provider are used up, so nothing was prepared and nothing will be signed.";
    const principal = principalOf();
    for (const code of ['wallet.paid_signatures_spent', 'wallet.paid_signatures_gone']) {
      const spent = answering(429, { error: { message: `${code}: ${words}`, data: { code: 'TOO_MANY_REQUESTS' } } });
      await expect(
        createPaidSignatureGate('http://p', INTERNAL, { s2s: undefined, fetcher: spent.fetcher }).spend(principal, ADDRESS, K),
      ).rejects.toMatchObject({
        code: 'trade.paid_signatures_spent',
        status: 429,
        message: words,
      });
    }
    const garbled = answering(200, { result: { data: { counted: 'yes' } } });
    await expect(
      createPaidSignatureGate('http://p', INTERNAL, { s2s: undefined, fetcher: garbled.fetcher }).spend(principal, ADDRESS, K),
    ).rejects.toMatchObject({
      code: 'trade.paid_signatures_unavailable',
    });
    const refused = answering(401, { error: { message: 'Authentication required' } });
    await expect(
      createPaidSignatureGate('http://p', INTERNAL, { s2s: undefined, fetcher: refused.fetcher }).spend(principal, ADDRESS, K),
    ).rejects.toMatchObject({
      code: 'trade.paid_signatures_unavailable',
    });
  });
});
