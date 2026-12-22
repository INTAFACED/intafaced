import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it, afterEach, beforeEach, vi } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import type { StepUpCheck } from '@intafaced/contracts';
import { parseAmount } from '@intafaced/ledger-client/money';
import {
  venueClientOrderId,
  type PlaceUserOrderIntent,
  type PlaceUserOrdersIntent,
  type PreparedVenueAction,
} from '@intafaced/venue-contracts';
import { seedTestVenue, startTestVenueServer, type TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import { HttpUserVenue } from './http-user-venue.js';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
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
const USER = '11111111-1111-4111-8111-1111111111e9';
const principal = {
  sub: USER,
  userId: USER,
  sid: '33333333-3333-4333-8333-3333333333e9',
  scopes: ['trade:read', 'trade:write'],
  tier: 'basic',
  mfa: false,
  expiresAt: new Date(TEST_NOW_MS + 600_000),
} as Principal;

const key = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade J-derivatives-03 reverse')));
const owner = key.address.toLowerCase();
const signer = { role: 'owner' as const, address: owner };
const sessionKey = privateKeyToAccount(keccak256(toHex('intafaced TEST trading session key svc-trade reverse')));
const sessionSigner = { role: 'agent' as const, address: sessionKey.address.toLowerCase() };
async function sign(prepared: PreparedVenueAction, account = key) {
  const t = prepared.typedData as TestVenueTypedData;
  const signature = await account.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
  return { digest: prepared.digest, signature, signedBy: account.address.toLowerCase() };
}
const noStepUp: StepUpCheck = {
  async require() {
    return { stepUpEventId: 'unused', consumedAt: null, replayed: false };
  },
};
const BUILDER: BuilderFeeValue = { address: '0x00000000000000000000000000000000000000b9', feeBps: a('1') };

const leg = (clientOrderKey: string, reduceOnly: boolean): PlaceUserOrderIntent => ({
  kind: 'place_order',
  symbol: 'ETH-PERP',
  side: 'sell',
  type: 'market',
  amount: a('1'),
  price: a('2900'),
  timeInForce: 'IOC',
  reduceOnly,
  clientOrderKey,
  builderFee: null,
});
const reverse = (k: string): PlaceUserOrdersIntent => ({
  kind: 'place_orders',
  actionKey: k,
  orders: [leg(`${k}:close`, true), leg(`${k}:open`, false)],
});

function closeServer(server: http.Server) {
  return new Promise<void>((resolve) => {
    server.closeAllConnections();
    server.close(() => resolve());
  });
}

describe('UserVenueDoor: orders signed together (J-derivatives-03 #9)', { timeout: 60_000 }, () => {
  let together: { server: http.Server; sim: TestVenueSimulator; url: string };
  let alone: { server: http.Server; sim: TestVenueSimulator; url: string };

  beforeAll(async () => {
    together = await startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', chainId: 84532, ordersPerAction: 10 });
    alone = await startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', chainId: 84532 });
    for (const { sim } of [together, alone]) {
      await seedTestVenue(sim);
      sim.deposit({ venueId: sim.venue.id, owner, subAccount: null }, 'USDC', a('100000'), 'deposit:test:dv03-reverse');
    }
  });
  afterAll(async () => {
    await closeServer(together.server);
    await closeServer(alone.server);
  });

  function door(url: string, store = new InMemoryPreparedActionStore()) {
    return {
      store,
      d: new UserVenueDoor({
        connect: () => HttpUserVenue.connect({ baseUrl: url, timeoutMs: 5000 }),
        appEnv: 'test',
        store,
        stepUp: noStepUp,
        builder: BUILDER,
        now: () => new Date(TEST_NOW_MS),
        listings: new StoreVenueRoutingGate(listedTestStore(['ETH-PERP'])),
        slippageCapBps: 50,
        closeSlippageBps: 1000,
      }),
    };
  }

  async function run(d: UserVenueDoor, intent: Parameters<UserVenueDoor['prepare']>[1]['intent'], actionKey?: string) {
    const prepared = await d.prepare(principal, { owner, signer, intent, ...(actionKey ? { actionKey } : {}) });
    return d.submit(principal, prepared.actionKey, await sign(prepared.prepared));
  }

  async function long(d: UserVenueDoor, tag: string) {
    expect(
      (await run(d, { kind: 'approve_builder_fee', builder: BUILDER.address, maxFeeBps: a('1') }, `builder:${owner}:${tag}`)).outcome,
    ).toMatchObject({ accepted: true });
    expect(
      (
        await run(
          d,
          { kind: 'update_leverage', symbol: 'ETH-PERP', leverageBps: 50_000, marginMode: 'isolated' },
          `leverage:${owner}:${tag}`,
        )
      ).outcome,
    ).toMatchObject({ accepted: true });
    const entry = { ...leg(`order:${owner}:${tag}:entry`, false), side: 'buy' as const, price: a('3100') };
    expect((await run(d, entry)).outcome).toMatchObject({ accepted: true, order: { status: 'filled' } });
  }

  it('status says how many orders the venue takes in one signed action', async () => {
    expect(await door(together.url).d.status()).toMatchObject({ available: true, ordersPerAction: 10, reversesTogether: true });
    expect(await door(alone.url).d.status()).toMatchObject({ available: true, ordersPerAction: 1, reversesTogether: false });
  });

  it("a venue whose orders a trading session's key signs: each order is signed on its own, except the two that turn a position round", async () => {
    together.sim.declareTradesSignedBy('session_key');
    try {
      expect(await door(together.url).d.status()).toMatchObject({
        available: true,
        tradesSignedBy: 'session_key',
        ordersPerAction: 1,
        reversesTogether: true,
      });
    } finally {
      together.sim.declareTradesSignedBy(null);
    }
    expect(await door(together.url).d.status()).toMatchObject({ available: true, ordersPerAction: 10 });
  });

  it('one signature: both orders carry our builder fee, each is answered, a retry is the stored action and places nothing new', async () => {
    const { d, store } = door(together.url);
    await long(d, 'r1');
    const k = `reverse:${owner}:r1`;
    const prepared = await d.prepare(principal, { owner, signer, intent: reverse(k) });
    expect(prepared).toMatchObject({ actionKey: k, reused: false, signed: false });
    const intent = prepared.prepared.intent as PlaceUserOrdersIntent;
    for (const o of intent.orders) expect(o.builderFee).toEqual({ builder: BUILDER.address, feeBps: a('1') });
    const signature = await sign(prepared.prepared);
    const first = await d.submit(principal, k, signature);
    expect(first).toMatchObject({ replayed: false, readBack: null, outcome: { definite: true, accepted: true } });
    if (!first.outcome.definite || !first.outcome.accepted) throw new Error('not accepted');
    expect(first.outcome.legs).toHaveLength(2);
    expect(first.outcome.legs![0]).toMatchObject({ accepted: true, order: { reduceOnly: true, status: 'filled' } });
    expect(first.outcome.legs![1]).toMatchObject({ accepted: true, order: { reduceOnly: false, status: 'filled' } });
    const account = { venueId: together.sim.venue.id, owner, subAccount: null };
    expect((await together.sim.positions(account)).value.find((p) => p.symbol === 'ETH-PERP')).toMatchObject({
      side: 'short',
      size: a('1'),
    });

    const fills = (await together.sim.fills(account, new Date(0))).value.length;
    expect(await d.prepare(principal, { owner, signer, intent: reverse(k) })).toMatchObject({ reused: true, signed: true });
    const again = await d.submit(principal, k, signature);
    expect(again.replayed).toBe(true);
    expect(again.outcome).toEqual(first.outcome);
    expect((await together.sim.fills(account, new Date(0))).value).toHaveLength(fills);

    const ids = intent.orders.map((o) => venueClientOrderId(together.sim.venue.id, o.clientOrderKey));
    expect([...(await store.sentBuilderFeeOrders(together.sim.venue.id, { owner, subAccount: null }, ids))].sort()).toEqual(
      [...ids].sort(),
    );
    expect([...(await store.builderFeeOrders(together.sim.venue.id, ids)).entries()].sort()).toEqual(ids.map((id) => [id, a('1')]).sort());
    expect((await store.routedOrders(new Date(TEST_NOW_MS), 50)).map((o) => o.venueClientOrderId)).toEqual(expect.arrayContaining(ids));
  });

  it('a venue that takes one order per signature refuses it before anything is stored or signed', async () => {
    const { d, store } = door(alone.url);
    await long(d, 'r2');
    const k = `reverse:${owner}:r2`;
    await expect(d.prepare(principal, { owner, signer, intent: reverse(k) })).rejects.toMatchObject({
      refusal: { code: 'not_offered' },
    });
    expect(await store.find(USER, k)).toBeNull();
  });

  it('refused at the door: an agent account, a group that is no reversal under a key, one order alone, and an order not keyed under the action', async () => {
    const { d, store } = door(together.url);
    const k = `reverse:${owner}:r3`;
    const [close, open] = reverse(k).orders as [PlaceUserOrderIntent, PlaceUserOrderIntent];
    const ownerOnly = { code: 'trade.venue_together_owner_only', status: 403 };
    await expect(d.prepare(principal, { owner, signer: sessionSigner, intent: reverse(k) }, { agentAccount: true })).rejects.toMatchObject(
      ownerOnly,
    );
    for (const orders of [
      [open, close],
      [{ ...close, reduceOnly: false }, open],
      [close, { ...open, amount: a('2') }],
      [close, { ...open, side: 'buy' as const }],
      [close, { ...open, type: 'limit' as const, timeInForce: 'GTC' as const }],
      [close, open, { ...open, clientOrderKey: `${k}:more` }],
    ])
      await expect(
        d.prepare(principal, { owner, signer: sessionSigner, intent: { kind: 'place_orders', actionKey: k, orders } }),
      ).rejects.toMatchObject(ownerOnly);
    await expect(
      d.prepare(principal, { owner, signer, intent: { kind: 'place_orders', actionKey: k, orders: [leg(`${k}:close`, true)] } }),
    ).rejects.toMatchObject({ code: 'trade.venue_request_invalid' });
    await expect(
      d.prepare(principal, {
        owner,
        signer,
        intent: { kind: 'place_orders', actionKey: k, orders: [leg(`${k}:close`, true), leg(`order:${owner}:elsewhere`, false)] },
      }),
    ).rejects.toMatchObject({ code: 'trade.venue_request_invalid' });
    expect(await store.find(USER, k)).toBeNull();
  });

  it('an order the listing gate would refuse alone is refused inside the action too', async () => {
    const { d } = door(together.url);
    const k = `reverse:${owner}:r4`;
    const intent: PlaceUserOrdersIntent = {
      kind: 'place_orders',
      actionKey: k,
      orders: [leg(`${k}:close`, true), { ...leg(`${k}:open`, false), symbol: 'BTC-PERP', price: a('59000') }],
    };
    await expect(d.prepare(principal, { owner, signer, intent })).rejects.toMatchObject({ status: 422 });
  });

  describe("a person's trading session turns a long of 1 round", () => {
    let venue: { server: http.Server; sim: TestVenueSimulator; url: string };
    const account = () => ({ venueId: venue.sim.venue.id, owner, subAccount: null });
    const held = async () => (await venue.sim.positions(account())).value.find((p) => p.symbol === 'ETH-PERP') ?? null;
    const send = async (d: UserVenueDoor, k: string) => {
      const { prepared } = await d.prepare(principal, { owner, signer: sessionSigner, intent: reverse(k) });
      return { prepared, answer: await d.submit(principal, k, await sign(prepared, sessionKey)) };
    };
    beforeEach(async () => {
      venue = await startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', chainId: 84532, ordersPerAction: 10 });
      await seedTestVenue(venue.sim);
      venue.sim.deposit({ venueId: venue.sim.venue.id, owner, subAccount: null }, 'USDC', a('100000'), 'deposit:test:dv03-session');
      const approval = { kind: 'approve_agent' as const, agentAddress: sessionSigner.address, agentName: 'session', validUntil: null };
      const approve = await venue.sim.prepare(account(), signer, approval);
      expect(await venue.sim.submit(approve, await sign(approve))).toMatchObject({ accepted: true });
    });
    afterEach(() => closeServer(venue.server));

    // Catches: the pair refused to a person's session key, which made a reverse two signed orders seconds apart; or a second builder fee on one signed action.
    it('in one signature, with one builder fee for both orders', async () => {
      const { d } = door(venue.url);
      await long(d, 's1');
      const { prepared, answer } = await send(d, `reverse:${owner}:s1`);
      const [close, open] = (prepared.intent as PlaceUserOrdersIntent).orders;
      expect(close!.builderFee).toEqual({ builder: BUILDER.address, feeBps: a('1') });
      expect(open!.builderFee).toEqual(close!.builderFee);
      expect(answer.outcome).toMatchObject({
        accepted: true,
        legs: [
          { accepted: true, order: { reduceOnly: true, status: 'filled' } },
          { accepted: true, order: { reduceOnly: false, status: 'filled' } },
        ],
      });
      expect(await held()).toMatchObject({ side: 'short', size: a('1') });
    });

    // Catches: a reverse built as one order of twice the size, which leaves twice the short when a stop or an earlier close was filled first.
    it.each([
      ['nothing closed before it', null],
      ['half closed before it', '0.5'],
      ['a stop closed it all first', '1'],
    ])('%s: it never ends with more than 1 on the other side, however often it is sent', async (_case, closedFirst) => {
      const { d } = door(venue.url);
      await long(d, 's2');
      if (closedFirst) {
        const first = { ...leg(`order:${owner}:s2:first`, true), amount: a(closedFirst) };
        expect((await run(d, first)).outcome).toMatchObject({ accepted: true });
      }
      const k = `reverse:${owner}:s2`;
      const { prepared, answer } = await send(d, k);
      const again = await d.submit(principal, k, await sign(prepared, sessionKey));
      expect(again).toMatchObject({ replayed: true, outcome: answer.outcome });
      const end = await held();
      expect(end?.side).toBe('short');
      expect(end!.size <= a('1')).toBe(true);
    });
  });
});
