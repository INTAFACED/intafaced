import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import type { StepUpCheck } from '@intafaced/contracts';
import { parseAmount } from '@intafaced/ledger-client/money';
import {
  encodeVenueWire,
  venueClientOrderId,
  type PlaceUserOrderIntent,
  type PreparedVenueAction,
  type VenueIntent,
} from '@intafaced/venue-contracts';
import {
  answerTestVenue,
  seedTestVenue,
  startTestVenueServer,
  type TestVenueSimulator,
  type TestVenueTypedData,
} from '@intafaced/venue-sim';
import { HttpUserVenue } from './http-user-venue.js';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { UserVenueDoor, type BuilderFeeValue } from './user-venue-door.js';

// #13511: a stop loss's cancel whose answer was lost while the venue still held the stop. Every later press of Cancel
// (or Move, which cancels first) was given the first, stuck cancel back and sent nothing, so the person kept a stop they
// could not change. A cancel is safe to send twice, so the next press is a new try that reaches the venue. The same for
// an open order's Cancel, one at a time or in one signed batch. Against the TEST venue simulator over loopback HTTP, on a
// TEST long of 1 ETH-PERP. Every figure is TEST.

const a = parseAmount;
const USER = '11111111-1111-4111-8111-111111113511';
const principal = {
  sub: USER,
  userId: USER,
  sid: '33333333-3333-4333-8333-333333333511',
  scopes: ['trade:read', 'trade:write'],
  tier: 'basic',
  mfa: false,
  expiresAt: new Date(Date.now() + 600_000),
} as Principal;

const key = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade 13511 lost cancel')));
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
const BUILDER: BuilderFeeValue = { address: '0x00000000000000000000000000000000000000b9', feeBps: a('1') };

const order = (k: string, over: Partial<PlaceUserOrderIntent> = {}): PlaceUserOrderIntent => ({
  kind: 'place_order',
  symbol: 'ETH-PERP',
  side: 'sell',
  type: 'limit',
  amount: a('1'),
  price: a('3300'),
  timeInForce: 'GTC',
  reduceOnly: true,
  clientOrderKey: `order:${owner}:${k}`,
  builderFee: null,
  ...over,
});
/** A stop loss for the whole TEST long, below the TEST mark (3000). */
const stopLoss = (k: string) =>
  order(k, { type: 'market', timeInForce: 'IOC', price: a('2660'), trigger: { price: a('2800'), source: 'mark', role: 'stop_loss' } });
/** An open limit buy resting under the TEST mark. */
const openBuy = (k: string) => order(k, { side: 'buy', price: a('2500'), amount: a('0.1'), reduceOnly: false });

function closeServer(server: http.Server) {
  return new Promise<void>((resolve) => {
    server.closeAllConnections();
    server.close(() => resolve());
  });
}

describe('UserVenueDoor: a cancel whose answer was lost while the venue still holds the order (#13511)', { timeout: 60_000 }, () => {
  let venue: { server: http.Server; sim: TestVenueSimulator; url: string };
  let d: UserVenueDoor;
  const store = new InMemoryPreparedActionStore();
  const account = () => ({ venueId: venue.sim.venue.id, owner, subAccount: null });
  const cloid = (k: string) => venueClientOrderId(venue.sim.venue.id, `order:${owner}:${k}`);
  const resting = async (k: string) => (await venue.sim.openOrders(account())).value.filter((o) => o.venueClientOrderId === cloid(k));
  /** The venue answers this owner's next submit with a 5xx and applies nothing, as near its request limit. */
  const loseNextAnswer = async () => {
    const body = JSON.stringify(encodeVenueWire({ owner, failBeforeApply: 1 }));
    const [status] = await answerTestVenue(venue.sim, 'POST', '/test/account-switches', body);
    expect(status).toBe(200);
  };
  const submits = async () => {
    const [, out] = await answerTestVenue(venue.sim, 'POST', '/test/requests', JSON.stringify(encodeVenueWire({ owner })));
    return (out as { writes: number }).writes;
  };

  beforeAll(async () => {
    venue = await startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', chainId: 84532, cancelsPerAction: 20 });
    await seedTestVenue(venue.sim);
    venue.sim.deposit(account(), 'USDC', a('100000'), 'deposit:test:13511-lost-cancel');
    d = new UserVenueDoor({
      connect: () => HttpUserVenue.connect({ baseUrl: venue.url, timeoutMs: 5000 }),
      appEnv: 'test',
      store,
      stepUp: noStepUp,
      builder: BUILDER,
      now: () => new Date(),
      listings: new StoreVenueRoutingGate(listedTestStore(['ETH-PERP'])),
      slippageCapBps: 50,
      closeSlippageBps: 1000,
    });
    await run({ kind: 'approve_builder_fee', builder: BUILDER.address, maxFeeBps: a('1') }, `builder:${owner}:13511`);
    await run({ kind: 'update_leverage', symbol: 'ETH-PERP', leverageBps: 50_000, marginMode: 'isolated' }, `leverage:${owner}:13511`);
    const entry = order('entry', { side: 'buy', type: 'market', timeInForce: 'IOC', price: a('3100'), reduceOnly: false });
    expect((await run(entry)).outcome).toMatchObject({ accepted: true, order: { status: 'filled' } });
  });
  afterAll(async () => closeServer(venue.server));

  /** One press: prepare, sign what is not signed yet, submit. */
  async function press(intent: VenueIntent, actionKey?: string) {
    const prepared = await d.prepare(principal, { owner, signer, intent, ...(actionKey ? { actionKey } : {}) });
    const sent = await d.submit(principal, prepared.actionKey, await sign(prepared.prepared));
    return { prepared, sent };
  }
  async function run(intent: VenueIntent, actionKey?: string) {
    return (await press(intent, actionKey)).sent;
  }

  it("a stop loss's lost cancel: the next press of Cancel reaches the venue and cancels it; a press after that changes nothing", async () => {
    expect((await run(stopLoss('sl'))).outcome).toMatchObject({ definite: true, accepted: true });
    expect(await resting('sl')).toHaveLength(1);
    const cancel: VenueIntent = { kind: 'cancel_order', symbol: 'ETH-PERP', clientOrderKey: `order:${owner}:sl` };

    await loseNextAnswer();
    const first = await press(cancel);
    expect(first.prepared.actionKey).toBe(`cancel:order:${owner}:sl`);
    expect(first.sent.outcome).toEqual({ definite: false, reason: 'venue_error_after_send' });
    // The venue still holds the stop at its old price: nothing cancelled it.
    expect(await resting('sl')).toMatchObject([{ trigger: { price: a('2800'), state: 'waiting' } }]);

    // The next press is a new try under its own key, prepared afresh, never the stuck cancel given back.
    const before = await submits();
    const second = await press(cancel);
    expect(second.prepared).toMatchObject({ actionKey: `cancel:order:${owner}:sl:retry:2`, reused: false, signed: false });
    expect(second.sent.outcome).toMatchObject({ definite: true, accepted: true });
    expect(await submits()).toBeGreaterThan(before);
    expect(await resting('sl')).toHaveLength(0);
    // The first try keeps its own stored answer.
    expect((await store.find(USER, first.prepared.actionKey))?.lastOutcome).toEqual({ definite: false, reason: 'venue_error_after_send' });

    // Taken: a press after that is that answer again, nothing new sent.
    const third = await d.prepare(principal, { owner, signer, intent: cancel });
    expect(third).toMatchObject({ actionKey: `cancel:order:${owner}:sl:retry:2`, reused: true, signed: true });
    expect(third.lastOutcome).toMatchObject({ definite: true, accepted: true });
  });

  it('Move after a lost cancel: its cancel reaches the venue, and the new stop rests at the new price', async () => {
    expect((await run(stopLoss('mv'))).outcome).toMatchObject({ definite: true, accepted: true });
    const cancel: VenueIntent = { kind: 'cancel_order', symbol: 'ETH-PERP', clientOrderKey: `order:${owner}:mv` };
    await loseNextAnswer();
    expect((await run(cancel)).outcome).toEqual({ definite: false, reason: 'venue_error_after_send' });
    expect(await resting('mv')).toHaveLength(1);

    // Move = cancel, then place the new stop (the desk's Exit orders on a venue that moves no trigger in place). Its cancel
    // is a new try the person signs, never the stuck one given back as "not known".
    const again = await press(cancel);
    expect(again.prepared).toMatchObject({ actionKey: `cancel:order:${owner}:mv:retry:2`, reused: false, signed: false });
    expect(again.sent.outcome).toMatchObject({ definite: true, accepted: true });
    const moved = order('mv-2', {
      type: 'market',
      timeInForce: 'IOC',
      price: a('2565'),
      trigger: { price: a('2700'), source: 'mark', role: 'stop_loss' },
    });
    expect((await run(moved)).outcome).toMatchObject({ definite: true, accepted: true });
    expect(await resting('mv')).toHaveLength(0);
    expect(await resting('mv-2')).toMatchObject([{ trigger: { price: a('2700'), state: 'waiting' } }]);
    await run({ kind: 'cancel_order', symbol: 'ETH-PERP', clientOrderKey: `order:${owner}:mv-2` });
  });

  it("an open order's lost cancel, one at a time and in one signed batch: the next press reaches the venue", async () => {
    expect((await run(openBuy('lim'))).outcome).toMatchObject({ definite: true, accepted: true });
    const one: VenueIntent = { kind: 'cancel_order', symbol: 'ETH-PERP', clientOrderKey: `order:${owner}:lim` };
    await loseNextAnswer();
    expect((await run(one)).outcome).toEqual({ definite: false, reason: 'venue_error_after_send' });
    expect(await resting('lim')).toHaveLength(1);
    expect((await run(one)).outcome).toMatchObject({ definite: true, accepted: true });
    expect(await resting('lim')).toHaveLength(0);

    expect((await run(openBuy('lim-b'))).outcome).toMatchObject({ definite: true, accepted: true });
    const batch: VenueIntent = { kind: 'cancel_orders', orders: [{ symbol: 'ETH-PERP', venueClientOrderId: cloid('lim-b') }] };
    const batchKey = `cancel-batch:${owner}:one-lim-b`;
    await loseNextAnswer();
    expect((await run(batch, batchKey)).outcome).toEqual({ definite: false, reason: 'venue_error_after_send' });
    expect(await resting('lim-b')).toHaveLength(1);
    const again = await press(batch, batchKey);
    expect(again.prepared.actionKey).toBe(`${batchKey}:retry:2`);
    expect(again.sent.outcome).toMatchObject({ definite: true, accepted: true });
    expect(await resting('lim-b')).toHaveLength(0);
  });

  it('a placed order whose answer was lost is still never sent again: only a cancel takes a new try', async () => {
    const place = openBuy('kept');
    await loseNextAnswer();
    const first = await press(place);
    expect(first.sent.outcome).toEqual({ definite: false, reason: 'venue_error_after_send' });
    const again = await d.prepare(principal, { owner, signer, intent: place });
    expect(again).toMatchObject({ actionKey: `order:${owner}:kept`, reused: true, signed: true });
  });
});
