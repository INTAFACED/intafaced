import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import type { StepUpCheck } from '@intafaced/contracts';
import { parseAmount } from '@intafaced/ledger-client/money';
import type { PlaceUserOrderIntent, PreparedVenueAction, VenueSignature } from '@intafaced/venue-contracts';
import { seedTestVenue, startTestVenueServer, type TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import { HttpUserVenue } from './http-user-venue.js';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { SessionKeys } from './session-key.js';
import { UserVenueDoor, UserVenueDoorError } from './user-venue-door.js';
import { MemoryTradingRestrictionRead, addsExposure, createIdentityTradingRestrictionRead } from './trading-restriction.js';

// J-support-public-20 #7: "the app refuses the customer's new orders" on the launch model. While identity holds a
// trading restriction on the person (a support agent's account freeze), the user-venue door prepares and sends no new
// order that adds exposure, and refuses when the restriction can't be read; a cancel and a reduce-only order still go,
// and an order prepared before the freeze is refused at its first send. Against the TEST venue simulator over loopback.

const a = parseAmount;
const USER = '11111111-1111-4111-8111-1111111120a7';
const principal = {
  sub: USER,
  userId: USER,
  sid: '33333333-3333-4333-8333-3333333320a7',
  scopes: ['trade:read', 'trade:write'],
  tier: 'basic',
  mfa: false,
  expiresAt: new Date(Date.now() + 600_000),
} as Principal;

const key = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade J-support-public-20 #7 restriction')));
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

describe('UserVenueDoor refuses new orders while identity restricts trading', () => {
  let server: http.Server;
  let sim: TestVenueSimulator;
  let url: string;
  let n = 0;

  beforeAll(async () => {
    ({ server, sim, url } = await startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', chainId: 84532 }));
    await seedTestVenue(sim);
    sim.deposit({ venueId: sim.venue.id, owner, subAccount: null }, 'USDC', a('100000'), 'deposit:test:20a7');
  });
  afterAll(
    () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  );

  const openOnVenue = async () => (await sim.openOrders({ venueId: sim.venue.id, owner, subAccount: null })).value.length;

  function door(restriction: MemoryTradingRestrictionRead, store = new InMemoryPreparedActionStore()): UserVenueDoor {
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
      tradingRestriction: restriction,
    });
  }
  const keyed = () => `order:${owner}:btc-usdc:r${++n}`;

  it('places a new order while no restriction holds', async () => {
    const d = door(new MemoryTradingRestrictionRead());
    const before = await openOnVenue();
    const prepared = await d.prepare(principal, { owner, signer, intent: { ...order(), clientOrderKey: keyed() } });
    const sent = await d.submit(principal, prepared.actionKey, await sign(prepared.prepared));
    expect(sent.outcome).toMatchObject({ definite: true, accepted: true });
    expect(await openOnVenue()).toBe(before + 1);
  });

  it('refuses a new order by name while restricted: nothing prepared, stored or sent', async () => {
    const restriction = new MemoryTradingRestrictionRead();
    restriction.restrictedUsers.add(USER);
    const store = new InMemoryPreparedActionStore();
    const d = door(restriction, store);
    const before = await openOnVenue();
    const clientOrderKey = keyed();
    await expect(d.prepare(principal, { owner, signer, intent: { ...order(), clientOrderKey } })).rejects.toMatchObject({
      code: 'trade.account_restricted',
      status: 403,
    });
    expect(await store.find(USER, clientOrderKey)).toBeNull();
    expect(await openOnVenue()).toBe(before);
  });

  it('refuses while the restriction cannot be read (fail closed)', async () => {
    const restriction = new MemoryTradingRestrictionRead();
    restriction.down = true;
    const d = door(restriction);
    await expect(d.prepare(principal, { owner, signer, intent: { ...order(), clientOrderKey: keyed() } })).rejects.toMatchObject({
      code: 'trade.account_restriction_unavailable',
      status: 503,
    });
  });

  it('an order prepared before the restriction is refused at its first send, and never reaches the venue', async () => {
    const restriction = new MemoryTradingRestrictionRead();
    const d = door(restriction);
    const before = await openOnVenue();
    const prepared = await d.prepare(principal, { owner, signer, intent: { ...order(), clientOrderKey: keyed() } });
    restriction.restrictedUsers.add(USER);
    await expect(d.submit(principal, prepared.actionKey, await sign(prepared.prepared))).rejects.toMatchObject({
      code: 'trade.account_restricted',
    });
    expect(await openOnVenue()).toBe(before);
  });

  it('a cancel of an order already resting still goes while restricted, so funds are never stranded', async () => {
    const restriction = new MemoryTradingRestrictionRead();
    const d = door(restriction);
    const clientOrderKey = keyed();
    const placed = await d.prepare(principal, { owner, signer, intent: { ...order(), clientOrderKey } });
    await d.submit(principal, placed.actionKey, await sign(placed.prepared));
    const resting = await openOnVenue();
    restriction.restrictedUsers.add(USER);
    const cancel = await d.prepare(principal, { owner, signer, intent: { kind: 'cancel_order', symbol: 'BTC-USDC', clientOrderKey } });
    const sent = await d.submit(principal, cancel.actionKey, await sign(cancel.prepared));
    expect(sent.outcome).toMatchObject({ definite: true, accepted: true });
    expect(await openOnVenue()).toBe(resting - 1);
  });

  it('refuses a new order with trade.account_frozen_self while self-frozen (never trade.account_restricted): nothing prepared, stored or sent (#12644)', async () => {
    const restriction = new MemoryTradingRestrictionRead();
    restriction.selfFrozenUsers.add(USER);
    const store = new InMemoryPreparedActionStore();
    const d = door(restriction, store);
    const before = await openOnVenue();
    const clientOrderKey = keyed();
    await expect(d.prepare(principal, { owner, signer, intent: { ...order(), clientOrderKey } })).rejects.toMatchObject({
      code: 'trade.account_frozen_self',
      status: 423,
    });
    expect(await store.find(USER, clientOrderKey)).toBeNull();
    expect(await openOnVenue()).toBe(before);
    // Lifting the self-freeze lets the same order go again.
    restriction.selfFrozenUsers.delete(USER);
    const prepared = await d.prepare(principal, { owner, signer, intent: { ...order(), clientOrderKey } });
    const sent = await d.submit(principal, prepared.actionKey, await sign(prepared.prepared));
    expect(sent.outcome).toMatchObject({ definite: true, accepted: true });
    expect(await openOnVenue()).toBe(before + 1);
  });

  it('an order prepared before a self-freeze is refused at its first send with trade.account_frozen_self, while a cancel still goes (#12644)', async () => {
    const restriction = new MemoryTradingRestrictionRead();
    const d = door(restriction);
    const restingKey = keyed();
    const placed = await d.prepare(principal, { owner, signer, intent: { ...order(), clientOrderKey: restingKey } });
    await d.submit(principal, placed.actionKey, await sign(placed.prepared));
    const prepared = await d.prepare(principal, { owner, signer, intent: { ...order(), clientOrderKey: keyed() } });
    const resting = await openOnVenue();
    restriction.selfFrozenUsers.add(USER);
    await expect(d.submit(principal, prepared.actionKey, await sign(prepared.prepared))).rejects.toMatchObject({
      code: 'trade.account_frozen_self',
      status: 423,
    });
    expect(await openOnVenue()).toBe(resting);
    const cancel = await d.prepare(principal, {
      owner,
      signer,
      intent: { kind: 'cancel_order', symbol: 'BTC-USDC', clientOrderKey: restingKey },
    });
    const sent = await d.submit(principal, cancel.actionKey, await sign(cancel.prepared));
    expect(sent.outcome).toMatchObject({ definite: true, accepted: true });
    expect(await openOnVenue()).toBe(resting - 1);
  });

  it('a self-frozen person gives no new agent permission at the plain door, prepared before or during the freeze', async () => {
    const restriction = new MemoryTradingRestrictionRead();
    const d = door(restriction);
    const ask = (name: string) => ({
      owner,
      signer,
      actionKey: `approve-agent:${owner}:${name}`,
      intent: {
        kind: 'approve_agent' as const,
        agentAddress: privateKeyToAccount(keccak256(toHex(`TEST frozen agent ${name}`))).address.toLowerCase(),
        agentName: 'other',
        validUntil: new Date(Date.now() + 86_400_000),
      },
    });
    const before = await d.prepare(principal, ask('before'));
    restriction.selfFrozenUsers.add(USER);
    const frozen = { code: 'trade.account_frozen_self', status: 423 };
    await expect.soft(d.prepare(principal, ask('during'))).rejects.toMatchObject(frozen);
    await expect.soft(d.submit(principal, before.actionKey, await sign(before.prepared))).rejects.toMatchObject(frozen);
  });

  it('refuses session start and unreadable freeze checks on approve_agent while keeping revoke_agent open (#12773)', async () => {
    const restriction = new MemoryTradingRestrictionRead();
    const store = new InMemoryPreparedActionStore();
    const d = door(restriction, store);
    const sessions = new SessionKeys({ door: d, ...d.sessionDeps });
    const withFam: Principal = { ...principal, fam: '44444444-4444-4444-8444-4444444420a7' };
    const addr = (tag: string) => privateKeyToAccount(keccak256(toHex(`TEST frozen agent 12773 ${tag}`))).address.toLowerCase();

    // Approve one agent before the freeze so we can prove revoke_agent still goes while frozen.
    const liveAgent = addr('live');
    const livePrep = await d.prepare(principal, {
      owner,
      signer,
      actionKey: `approve-agent:${owner}:live-12773`,
      intent: { kind: 'approve_agent', agentAddress: liveAgent, agentName: 'live', validUntil: new Date(Date.now() + 86_400_000) },
    });
    const liveSent = await d.submit(principal, livePrep.actionKey, await sign(livePrep.prepared));
    expect(liveSent.outcome).toMatchObject({ definite: true, accepted: true });

    // Prepare a trading session before the freeze (left unsigned).
    const preFreezeSessionAgent = addr('pre-session');
    const preFreezeSession = await sessions.start(withFam, owner, preFreezeSessionAgent);

    // Self-freeze turns on: fresh session start, re-asking the unsigned session, and submitting it all refuse 423.
    restriction.selfFrozenUsers.add(USER);
    const frozen = { code: 'trade.account_frozen_self', status: 423 };
    await expect(sessions.start(withFam, owner, addr('during-session'))).rejects.toMatchObject(frozen);
    await expect(sessions.start(withFam, owner, preFreezeSessionAgent)).rejects.toMatchObject(frozen);
    await expect(d.submit(withFam, preFreezeSession.actionKey, await sign(preFreezeSession.prepared))).rejects.toMatchObject(frozen);

    // Nothing new was stored or approved on the venue.
    const duringKey = `approve-agent:${owner}:during-store-12773`;
    await expect(
      d.prepare(principal, {
        owner,
        signer,
        actionKey: duringKey,
        intent: {
          kind: 'approve_agent',
          agentAddress: addr('during-store'),
          agentName: 'other',
          validUntil: new Date(Date.now() + 86_400_000),
        },
      }),
    ).rejects.toMatchObject(frozen);
    expect(await store.find(USER, duringKey)).toBeNull();
    const agentsDuringFreeze = (await sim.agents({ venueId: sim.venue.id, owner, subAccount: null })).value.map((x) => x.address);
    expect(agentsDuringFreeze).not.toContain(preFreezeSessionAgent);

    // revoke_agent still goes while self-frozen so existing keys can always be pulled.
    const revoke = await d.prepare(principal, {
      owner,
      signer,
      actionKey: `revoke-agent:${owner}:live-12773`,
      intent: { kind: 'revoke_agent', agentAddress: liveAgent },
    });
    const revoked = await d.submit(principal, revoke.actionKey, await sign(revoke.prepared));
    expect(revoked.outcome).toMatchObject({ definite: true, accepted: true });

    // Fail closed when identity's restriction read is unavailable.
    restriction.selfFrozenUsers.delete(USER);
    restriction.down = true;
    await expect(sessions.start(withFam, owner, addr('down-session'))).rejects.toMatchObject({
      code: 'trade.account_restriction_unavailable',
      status: 503,
    });
    await expect(d.submit(withFam, preFreezeSession.actionKey, await sign(preFreezeSession.prepared))).rejects.toMatchObject({
      code: 'trade.account_restriction_unavailable',
      status: 503,
    });

    // Once identity is back and the freeze is lifted, approving an agent works again (even if trading-restricted or email-unproved).
    restriction.down = false;
    restriction.restrictedUsers.add(USER);
    restriction.unprovedUsers.add(USER);
    const afterLift = await sessions.start(withFam, owner, addr('after-lift'));
    const approved = await d.submit(withFam, afterLift.actionKey, await sign(afterLift.prepared));
    expect(approved.outcome).toMatchObject({ definite: true, accepted: true });
  });

  it('only an order that adds exposure is checked', () => {
    expect(addsExposure(order())).toBe(true);
    expect(addsExposure(order({ reduceOnly: true }))).toBe(false);
    expect(addsExposure({ kind: 'place_orders', orders: [order({ reduceOnly: true }), order()] } as never)).toBe(true);
    expect(addsExposure({ kind: 'place_orders', orders: [order({ reduceOnly: true })] } as never)).toBe(false);
    expect(addsExposure({ kind: 'cancel_order', symbol: 'BTC-USDC', clientOrderKey: 'k' })).toBe(false);
  });

  it('uses the live rank fee discount carried on the trading restriction read without a second rank call', async () => {
    const restriction = new MemoryTradingRestrictionRead();
    restriction.rankFeeDiscountBps.set(USER, 5000);
    let rankCalls = 0;
    const builder = { address: '0x0000000000000000000000000000000000000001', feeBps: a('0.4') };
    const d = new UserVenueDoor({
      connect: () => HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 }) as never,
      appEnv: 'test',
      store: new InMemoryPreparedActionStore(),
      stepUp: noStepUp,
      builder,
      now: () => new Date(),
      listings: new StoreVenueRoutingGate(listedTestStore(['BTC-USDC'])),
      ordersPageMax: 50,
      slippageCapBps: null,
      closeSlippageBps: 1000,
      tradingRestriction: restriction,
      feeDiscounts: {
        rankBps: async () => {
          rankCalls++;
          return 2500;
        },
        coupons: null,
      },
    });
    const approve = await d.prepare(principal, {
      owner,
      signer,
      intent: { kind: 'approve_builder_fee', builder: builder.address, maxFeeBps: a('0.5') },
      actionKey: `approve-builder:${USER}:restriction-rank`,
    });
    await d.submit(principal, approve.actionKey, await sign(approve.prepared));
    const sell = () => order({ side: 'sell', price: a('90000'), clientOrderKey: keyed() });
    const prepared = await d.prepare(principal, { owner, signer, intent: sell() });
    expect(rankCalls).toBe(0);
    expect(prepared.prepared.intent.kind).toBe('place_order');
    if (prepared.prepared.intent.kind === 'place_order') {
      expect(prepared.prepared.intent.builderFee?.feeBps).toBe(a('0.2'));
    }
    // When identity does not include rankFeeDiscountBps (e.g. an older identity instance), the door falls back to rankBps.
    restriction.rankFeeDiscountBps.delete(USER);
    const fallback = await d.prepare(principal, { owner, signer, intent: sell() });
    expect(rankCalls).toBe(1);
    if (fallback.prepared.intent.kind === 'place_order') {
      expect(fallback.prepared.intent.builderFee?.feeBps).toBe(a('0.3'));
    }
  });

  it('a withdrawal to a sanctioned destination is refused before the step-up', async () => {
    const listed = `0x${'ba'.repeat(20)}`;
    let stepUps = 0;
    // Refuses the listed address whichever check the door asks.
    const gate = new Proxy(
      {},
      {
        get:
          () =>
          async (...args: unknown[]) => {
            if (JSON.stringify(args).includes(listed)) throw new UserVenueDoorError('listed', 'trade.wallet_sanctioned', 403);
          },
      },
    );
    const d = new UserVenueDoor({
      connect: () => HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 }) as never,
      appEnv: 'test',
      store: new InMemoryPreparedActionStore(),
      stepUp: { require: async () => ((stepUps += 1), { stepUpEventId: 'x', consumedAt: null, replayed: false }) },
      builder: null,
      now: () => new Date(),
      listings: new StoreVenueRoutingGate(listedTestStore(['BTC-USDC'])),
      ordersPageMax: 50,
      slippageCapBps: null,
      closeSlippageBps: 1000,
      walletConnection: gate as never,
    });
    const intent = {
      kind: 'withdraw' as const,
      asset: 'USDC',
      amount: a('10'),
      destination: listed,
      withdrawalKey: `withdraw:${owner}:listed`,
    };
    await expect.soft(d.prepare(principal, { owner, signer, intent })).rejects.toMatchObject({ code: 'trade.wallet_sanctioned' });
    expect(stepUps).toBe(0);
  });
});

describe("identity's trading restriction read", () => {
  const ID = '11111111-1111-4111-8111-1111111120a8';
  const reading = (answer: (url: string) => Response) =>
    createIdentityTradingRestrictionRead({
      baseUrl: 'http://identity.test/',
      internalSecret: 'a-trading-restriction-read-test-secret-32x',
      fetchFn: (async (input: string | URL | Request) => answer(String(input))) as typeof fetch,
    });
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  it('asks the record path for the person once and answers its restricted flag, self-freeze flag, email proof and optional rank discount', async () => {
    const asked: string[] = [];
    const read = reading((url) => {
      asked.push(url);
      return json({ userId: ID, restricted: true, selfFrozen: true, emailProof: 'missing', rankFeeDiscountBps: 25 });
    });
    expect(await read.read(ID)).toEqual({ restricted: true, selfFrozen: true, emailProof: 'missing', rankFeeDiscountBps: 25 });
    expect(asked).toEqual([`http://identity.test/internal/trading-restriction/${ID}`]);
  });

  it('a refusal, an answer for another person, or a reply off the record is unavailable, never unrestricted', async () => {
    await expect(
      reading(() => json({ error: 'account not found', code: 'identity.account_not_found' }, 404)).read(ID),
    ).rejects.toMatchObject({
      name: 'TradingRestrictionUnavailable',
    });
    await expect(
      reading(() =>
        json({ userId: '11111111-1111-4111-8111-1111111120a9', restricted: false, selfFrozen: false, emailProof: 'accepted' }),
      ).read(ID),
    ).rejects.toMatchObject({ name: 'TradingRestrictionUnavailable' });
    await expect(reading(() => json({ userId: ID })).read(ID)).rejects.toMatchObject({ name: 'TradingRestrictionUnavailable' });
    // An answer with no email proof or no selfFrozen flag is off the record: unavailable, never read as clear.
    await expect(reading(() => json({ userId: ID, restricted: false, selfFrozen: false })).read(ID)).rejects.toMatchObject({
      name: 'TradingRestrictionUnavailable',
    });
    await expect(reading(() => json({ userId: ID, restricted: false, emailProof: 'accepted' })).read(ID)).rejects.toMatchObject({
      name: 'TradingRestrictionUnavailable',
    });
    await expect(
      reading(() => {
        throw new Error('TEST: connection refused');
      }).read(ID),
    ).rejects.toMatchObject({ name: 'TradingRestrictionUnavailable' });
  });
});
