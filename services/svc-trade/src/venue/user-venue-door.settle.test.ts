import http from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import { parseAmount as a } from '@intafaced/ledger-client/money';
import { venueClientOrderId, type PlaceUserOrderIntent, type PreparedVenueAction, type VenueIntent } from '@intafaced/venue-contracts';
import { seedTestVenue, startTestVenueServer, type TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import { HttpUserVenue } from './http-user-venue.js';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { UserVenueDoor } from './user-venue-door.js';

const NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
/** Our service's and the exchange's. */
const clock = { now: NOW_MS };
const USER = '11111111-1111-4111-8111-1111111111f1';
const principal = {
  sub: USER,
  userId: USER,
  sid: '33333333-3333-4333-8333-3333333333f1',
  scopes: ['trade:read', 'trade:write'],
  tier: 'basic',
  mfa: false,
  expiresAt: new Date(NOW_MS + 600_000),
} as Principal;
const key = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade settle')));
const owner = key.address.toLowerCase();
const signer = { role: 'owner' as const, address: owner };
const BUILDER = { address: '0x00000000000000000000000000000000000000b9', feeBps: a('1') };

async function sign(prepared: PreparedVenueAction) {
  const t = prepared.typedData as TestVenueTypedData;
  const signature = await key.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
  return { digest: prepared.digest, signature, signedBy: owner };
}
const buy = (tag: string): PlaceUserOrderIntent => ({
  kind: 'place_order',
  symbol: 'ETH-PERP',
  side: 'buy',
  type: 'market',
  amount: a('1'),
  price: a('3100'),
  timeInForce: 'IOC',
  reduceOnly: false,
  clientOrderKey: `order:${owner}:settle:${tag}`,
  builderFee: null,
});
const withStop = (tag: string): VenueIntent => {
  const actionKey = `order:${owner}:settle:${tag}`;
  const entry = { ...buy(tag), clientOrderKey: `${actionKey}:entry` };
  const stop = {
    ...entry,
    side: 'sell' as const,
    price: a('2520'),
    reduceOnly: true,
    clientOrderKey: `${actionKey}:stop_loss`,
    parentClientOrderKey: entry.clientOrderKey,
    trigger: { price: a('2800'), source: 'mark' as const, role: 'stop_loss' as const },
  };
  return { kind: 'place_orders', actionKey, orders: [entry, stop] };
};

describe('UserVenueDoor.settleUnanswered: what became of an action whose answer was lost', { timeout: 60_000 }, () => {
  let venue: { server: http.Server; sim: TestVenueSimulator; url: string };
  beforeAll(async () => {
    venue = await startTestVenueServer({
      host: '127.0.0.1',
      port: 0,
      appEnv: 'test',
      chainId: 84532,
      clock: () => new Date(clock.now),
    });
    venue.sim.declareExitsWithEntry(true);
    await seedTestVenue(venue.sim);
    venue.sim.deposit({ venueId: venue.sim.venue.id, owner, subAccount: null }, 'USDC', a('100000'), 'deposit:test:settle');
    const { door } = bench();
    const first = [
      ['builder', { kind: 'approve_builder_fee', builder: BUILDER.address, maxFeeBps: BUILDER.feeBps }],
      ['leverage', { kind: 'update_leverage', symbol: 'ETH-PERP', leverageBps: 50_000, marginMode: 'isolated' }],
    ] as const;
    for (const [name, intent] of first) {
      const made = await door.prepare(principal, { owner, signer, intent, actionKey: `${name}:${owner}:settle` });
      expect((await door.submit(principal, made.actionKey, await sign(made.prepared))).outcome).toMatchObject({ accepted: true });
    }
  });
  afterAll(
    () =>
      new Promise<void>((resolve) => {
        venue.server.closeAllConnections();
        venue.server.close(() => resolve());
      }),
  );

  beforeEach(() => void (clock.now = NOW_MS));

  const bench = () => {
    const store = new InMemoryPreparedActionStore();
    const door = new UserVenueDoor({
      connect: () => HttpUserVenue.connect({ baseUrl: venue.url, timeoutMs: 5000 }),
      appEnv: 'test',
      store,
      stepUp: { require: async () => ({ stepUpEventId: 'unused', consumedAt: null, replayed: false }) },
      builder: BUILDER,
      now: () => new Date(clock.now),
      listings: new StoreVenueRoutingGate(listedTestStore(['ETH-PERP'])),
      slippageCapBps: 50,
      closeSlippageBps: 1000,
    });
    return { store, door };
  };
  const onVenue = async (intent: PlaceUserOrderIntent) =>
    (
      await venue.sim.orderByClientId(
        { venueId: venue.sim.venue.id, owner, subAccount: null },
        venueClientOrderId(venue.sim.venue.id, intent.clientOrderKey),
      )
    ).value;

  // Catches: the app says "never sent, order again" while the first signature is still on its way, and both orders land.
  it('withdraws what it never sent, so the signature that arrives later buys nothing', async () => {
    const { door } = bench();
    const intent = buy('late');
    const prepared = await door.prepare(principal, { owner, signer, intent });
    const signature = await sign(prepared.prepared);
    expect(await door.settleUnanswered(principal, prepared.actionKey)).toMatchObject({ state: 'never_sent' });
    const late = (await door.submit(principal, prepared.actionKey, signature)).outcome;
    expect(late).toMatchObject({ definite: true, accepted: false, refusal: { code: 'never_sent' } });
    expect(await onVenue(intent)).toBeNull();
    expect(await door.settleUnanswered(principal, prepared.actionKey)).toMatchObject({ state: 'never_sent' });
  });

  it('says what the exchange said when only the way back to the app was cut', async () => {
    const { door } = bench();
    const intent = buy('answered');
    const prepared = await door.prepare(principal, { owner, signer, intent });
    await door.submit(principal, prepared.actionKey, await sign(prepared.prepared));
    expect(await door.settleUnanswered(principal, prepared.actionKey)).toMatchObject({ state: 'accepted' });
    expect(await onVenue(intent)).toMatchObject({ status: 'filled' });
  });

  // Catches: "you can send it again" while the exchange may still take the first one, or never saying it, which locks the market.
  it.each([
    ['one order', (tag: string) => buy(tag)],
    ['an order with its stop', (tag: string) => withStop(tag)],
  ])('%s waits while the exchange may still take it, and lapses only after its own deadline', async (_, made) => {
    const { door, store } = bench();
    const intent = made(`unanswered-${_.length}`);
    const prepared = await door.prepare(principal, { owner, signer, intent });
    await store.signOnce(USER, prepared.actionKey, await sign(prepared.prepared), new Date(clock.now));
    expect(await door.settleUnanswered(principal, prepared.actionKey)).toEqual({ state: 'waiting', detail: null });
    clock.now = prepared.prepared.expiresAtMs! + 24 * 60 * 60_000;
    expect(await door.settleUnanswered(principal, prepared.actionKey)).toEqual({ state: 'lapsed', detail: null });
  });

  // Catches: a person's request withdrawing a stop our own engine is about to place, which leaves the position without one.
  it("refuses a key signed by one of our own engines, and somebody else's", async () => {
    const { door, store } = bench();
    const prepared = await door.prepare(principal, { owner, signer, intent: buy('mine') });
    const engine = { ...prepared.prepared, signer: { role: 'agent' as const, address: '0x00000000000000000000000000000000000000e1' } };
    await store.insertOnce(USER, 'protection:engine-stop', engine, new Date(NOW_MS));
    await expect(door.settleUnanswered(principal, 'protection:engine-stop')).rejects.toMatchObject({ code: 'trade.venue_action_unknown' });
    const other = { ...principal, sub: 'x', userId: '11111111-1111-4111-8111-1111111111f2' } as Principal;
    await expect(door.settleUnanswered(other, prepared.actionKey)).rejects.toMatchObject({ code: 'trade.venue_action_unknown' });
    expect((await store.find(USER, 'protection:engine-stop'))?.lastOutcome ?? null).toBeNull();
  });
});
