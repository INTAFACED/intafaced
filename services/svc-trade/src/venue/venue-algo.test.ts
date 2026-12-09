import type http from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { keccak256, toHex, type TypedDataDefinition } from 'viem';
import { privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import { parseAmount } from '@intafaced/ledger-client/money';
import type { PlaceUserOrderIntent, PreparedVenueAction, UserVenueAccount } from '@intafaced/venue-contracts';
import { seedTestVenue, startTestVenueServer, type TestVenueSimulator } from '@intafaced/venue-sim';
import { HttpUserVenue } from './http-user-venue.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { MemoryFreezeRead } from '../quant/live-run/ports.js';
import { InMemorySpotConditionalStore } from './spot-conditional-store.js';
import { SpotConditionalError, VenueSpotConditionals } from './spot-conditionals.js';
import { UserVenueDoor } from './user-venue-door.js';
import { MemoryVenueListingStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
import { InMemoryVenueAlgoStore } from './venue-algo-store.js';
import { VenueAlgoOrders } from './venue-algo.js';
import { TradeError } from '../spot/types.js';

// J-cex-spot-15 #6 in svc-trade: a TWAP on the person's own venue account, run by our engine, against the TEST venue
// simulator over HTTP. Each slice is an immediate-or-cancel order signed by the spot-order agent key the person approved;
// the venue holds the funds; nothing here is posted. Every figure is TEST. Each test lists a TEST spot market of its own,
// so its book and its last trade are only what the test puts there.

const a = parseAmount;
const USER = '11111111-1111-4111-8111-11111111a156';
const person = {
  sub: USER,
  userId: USER,
  sid: '33333333-3333-4333-8333-3333333333a6',
  scopes: ['trade:read', 'trade:write'],
  tier: 'basic',
  mfa: false,
  expiresAt: new Date(Date.now() + 600_000),
} as Principal;
const wallet = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade venue algo')));
const owner = wallet.address.toLowerCase();
const BUILDER = '0x00000000000000000000000000000000000000b3';
const SEED = 'intafaced unit TEST venue algo seed';
const trader = (name: string) => privateKeyToAccount(keccak256(toHex(`intafaced TEST venue algo trader ${name}`)));
const MINUTE = 60_000;

async function refusedWith(p: Promise<unknown>): Promise<{ code: string; status?: number }> {
  try {
    await p;
  } catch (err) {
    if (err instanceof TradeError) return { code: err.code };
    if (err instanceof SpotConditionalError) return { code: err.code, status: err.status };
    throw err;
  }
  throw new Error('expected a refusal');
}

describe('a TWAP on the person’s venue account, run by our engine (J-cex-spot-15 #6)', { timeout: 60_000 }, () => {
  let server: http.Server;
  let sim: TestVenueSimulator;
  let url: string;
  let venueId: string;
  beforeAll(async () => {
    ({ server, sim, url } = await startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', chainId: 84532 }));
    await seedTestVenue(sim);
    venueId = ((await (await fetch(`${url}/venue`)).json()) as { venue: { id: string } }).venue.id;
  });
  afterAll(
    () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  );

  let door: UserVenueDoor;
  let store: InMemoryVenueAlgoStore;
  let listings: MemoryVenueListingStore;
  let spot: VenueSpotConditionals;
  let algo: VenueAlgoOrders;
  let freeze: MemoryFreezeRead;
  let clock: number;
  let n = 0;
  const id = (tag: string) => `${tag}-${(n += 1)}`;
  let SYM = '';
  let BASE = '';

  const account = (who = owner): UserVenueAccount => ({ venueId, owner: who, subAccount: null });
  const balances = async () => (await sim.balances(account())).value.filter((b) => b.asset === 'USDC' || b.asset === BASE);
  const openOrders = async () => (await sim.openOrders(account())).value.filter((o) => o.symbol === SYM);
  const fillsOf = async (cloid: string | null) =>
    (await sim.fills(account(), new Date(0))).value.filter((x) => x.venueClientOrderId === cloid);

  async function signAndSend(prepared: { actionKey: string; prepared: PreparedVenueAction }) {
    const t = prepared.prepared.typedData as TypedDataDefinition;
    const signature = await wallet.signTypedData(t);
    return door.submit(person, prepared.actionKey, { digest: prepared.prepared.digest, signature, signedBy: owner });
  }

  async function outside(
    key: PrivateKeyAccount,
    intent: Omit<PlaceUserOrderIntent, 'kind' | 'builderFee' | 'reduceOnly' | 'clientOrderKey'>,
  ) {
    const who = key.address.toLowerCase();
    const prepared = await sim.prepare(
      account(who),
      { role: 'owner', address: who },
      { kind: 'place_order', reduceOnly: false, builderFee: null, clientOrderKey: `order:${who}:${id('o')}`, ...intent },
    );
    const signature = await key.signTypedData(prepared.typedData as TypedDataDefinition);
    return sim.submit(prepared, { digest: prepared.digest, signature, signedBy: who });
  }

  const seller = trader('seller');
  const buyer = trader('buyer');
  /** One TEST print at `price`: the last trade a trigger here is judged on. */
  async function printAt(price: string) {
    await outside(seller, { symbol: SYM, side: 'sell', type: 'limit', amount: a('0.1'), price: a(price), timeInForce: 'GTC' });
    await outside(buyer, { symbol: SYM, side: 'buy', type: 'limit', amount: a('0.1'), price: a(price), timeInForce: 'IOC' });
  }

  beforeEach(async () => {
    BASE = `VA${(n += 1)}X`;
    SYM = `${BASE}-USDC`;
    const added = await fetch(`${url}/test/market-add`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ symbol: SYM, baseAsset: BASE, quoteAsset: 'USDC', maxOrderQty: null, maxOrderNotional: null }),
    });
    expect(added.status).toBe(200);
    listings = new MemoryVenueListingStore();
    await listings.appendListing({
      venueId,
      symbol: SYM,
      version: 1,
      change: 'listing',
      opensAt: new Date('2026-01-01T00:00:00.000Z'),
      delistsAt: null,
      routing: 'show',
      approvalId: `test-stack-listing:${venueId}:${SYM}`,
      proposerId: 'TEST fixture',
      approverId: 'TEST fixture approval',
      executorId: 'TEST fixture',
      reason: 'TEST fixture listing',
      recordedAt: new Date('2026-01-01T00:00:00.000Z'),
    });
    door = new UserVenueDoor({
      connect: () => HttpUserVenue.connect({ baseUrl: url, timeoutMs: 5000 }),
      appEnv: 'test',
      store: new InMemoryPreparedActionStore(),
      stepUp: { check: async () => ({ ok: true }) } as never,
      builder: { address: BUILDER, feeBps: a('1') },
      listings: new StoreVenueRoutingGate(listings),
      ordersPageMax: 100,
      slippageCapBps: 500,
      closeSlippageBps: 1000,
      spreadLimitBps: 5000,
      now: () => new Date(),
    } as never);
    freeze = new MemoryFreezeRead();
    clock = Date.now();
    const now = () => new Date(clock);
    spot = new VenueSpotConditionals({
      door,
      store: new InMemorySpotConditionalStore(),
      keySeed: SEED,
      liveTier: async () => 'basic',
      freeze,
      now,
    });
    store = new InMemoryVenueAlgoStore();
    algo = new VenueAlgoOrders({ door, store, agent: spot, now });
    for (const [who, asset] of [
      [owner, 'USDC'],
      [owner, BASE],
      [seller.address.toLowerCase(), BASE],
      [buyer.address.toLowerCase(), 'USDC'],
    ] as const)
      sim.deposit(account(who), asset, a(asset === 'USDC' ? '100000' : '10'), `chain:venue-algo:${id('d')}`);
    await printAt('100');
  });

  async function approveAgent() {
    if ((await spot.agent(person, owner)).approved) return;
    expect((await signAndSend(await spot.prepareAgent(person, owner))).outcome).toMatchObject({ accepted: true });
  }

  const twap = (over: Record<string, unknown> = {}) => ({
    owner,
    kind: 'twap',
    symbol: SYM,
    side: 'buy',
    totalQty: '3',
    durationMs: 3 * MINUTE,
    sliceIntervalMs: MINUTE,
    limitPrice: '110',
    clientAlgoId: id('algo'),
    ...over,
  });

  it('a cancel answered after the engine read the row: no slice is sent', async () => {
    await approveAgent();
    await outside(seller, { symbol: SYM, side: 'sell', type: 'limit', amount: a('5'), price: a('104'), timeInForce: 'GTC' });
    const made = await algo.create(person, twap(), 'DE');
    const live = store.live.bind(store);
    store.live = async () => {
      const rows = await live();
      expect(await algo.cancel(person, made.id)).toMatchObject({ status: 'cancelled' });
      return rows;
    };
    expect.soft(await algo.tick()).toEqual({ sent: 0 });
    expect(await algo.get(person, made.id)).toMatchObject({ status: 'cancelled', childrenEmitted: 0, filledQty: '0' });
  });

  it('a slice claimed before a crash is still sent once on the next pass, under its own key', async () => {
    await approveAgent();
    await outside(seller, { symbol: SYM, side: 'sell', type: 'limit', amount: a('5'), price: a('104'), timeInForce: 'GTC' });
    const made = await algo.create(person, twap(), 'DE');
    const send = spot.sendAsAgent.bind(spot);
    let crashed = false;
    spot.sendAsAgent = async (row, intent) => {
      if (!crashed) {
        crashed = true;
        expect((await store.get(USER, made.id))?.status).toBe('sending');
        throw new Error('simulated worker crash after claim, before signing');
      }
      return send(row, intent);
    };
    // First pass claims slice 0 (`active` -> `sending`), then crashes before signing.
    expect(await algo.tick()).toEqual({ sent: 0 });
    expect(await algo.get(person, made.id)).toMatchObject({ status: 'sending', state: 'live', childrenEmitted: 0, filledQty: '0' });
    // Next pass finishes the claimed slice once under its key, and returns the schedule to `active`.
    expect(await algo.tick()).toEqual({ sent: 1 });
    const after = await algo.get(person, made.id);
    expect(after).toMatchObject({ status: 'active', state: 'live', nextSliceIndex: 1, childrenEmitted: 1, filledQty: '1' });
    expect(await fillsOf(after.children[0]!.venueClientOrderId)).toHaveLength(1);
    expect(await algo.tick()).toEqual({ sent: 0 });
  });

  it('a cancel while a slice is sending holds in cancelling until that slice settles, then sends no further slices', async () => {
    await approveAgent();
    await outside(seller, { symbol: SYM, side: 'sell', type: 'limit', amount: a('5'), price: a('104'), timeInForce: 'GTC' });
    const made = await algo.create(person, twap(), 'DE');
    const send = spot.sendAsAgent.bind(spot);
    spot.sendAsAgent = async (row, intent) => {
      // Cancel arrives after slice 0 was claimed (`sending`), before the venue answers.
      expect(await refusedWith(algo.amend(person, made.id, { totalQty: a('2') }))).toEqual({ code: 'trade.algo_bad_state' });
      expect(await algo.cancel(person, made.id)).toMatchObject({ status: 'cancelling', state: 'canceled' });
      expect(await algo.cancel(person, made.id)).toMatchObject({ status: 'cancelling', state: 'canceled' });
      return send(row, intent);
    };
    expect(await algo.tick()).toEqual({ sent: 1 });
    expect(await algo.get(person, made.id)).toMatchObject({
      status: 'cancelled',
      state: 'canceled',
      nextSliceIndex: 1,
      childrenEmitted: 1,
      filledQty: '1',
    });
    // Later passes send nothing more.
    clock += 5 * MINUTE;
    expect(await algo.tick()).toEqual({ sent: 0 });
    expect(await algo.get(person, made.id)).toMatchObject({ status: 'cancelled', childrenEmitted: 1, filledQty: '1' });
  });

  it('an account freeze while a slice is sending moves to cancelling and never resumes active', async () => {
    await approveAgent();
    await outside(seller, { symbol: SYM, side: 'sell', type: 'limit', amount: a('5'), price: a('104'), timeInForce: 'GTC' });
    const made = await algo.create(person, twap(), 'DE');
    const send = spot.sendAsAgent.bind(spot);
    spot.sendAsAgent = async (row, intent) => {
      await algo.applySelfFreeze(USER);
      return send(row, intent);
    };
    expect(await algo.tick()).toEqual({ sent: 1 });
    expect(await algo.get(person, made.id)).toMatchObject({ status: 'cancelled', failure: 'account_frozen' });
    clock += 5 * MINUTE;
    expect(await algo.tick()).toEqual({ sent: 0 });
  });

  /** An operator stops routing new orders to the test's market: our own door refuses every new order on it. */
  async function stopRouting() {
    expect(
      await listings.appendListing({
        venueId,
        symbol: SYM,
        version: 2,
        change: 'routing',
        opensAt: new Date('2026-01-01T00:00:00.000Z'),
        delistsAt: null,
        routing: 'stop',
        approvalId: `test-routing-stop:${venueId}:${SYM}`,
        proposerId: 'TEST fixture',
        approverId: 'TEST fixture approval',
        executorId: 'TEST fixture',
        reason: 'TEST fixture routing stop',
        recordedAt: new Date(),
      }),
    ).toBe('written');
  }

  it('a slice our own door refuses (routing stopped) fails the order with the reason in words, not sending for good', async () => {
    await approveAgent();
    const made = await algo.create(person, twap(), 'DE');
    await stopRouting();
    expect(await algo.tick()).toEqual({ sent: 1 });
    const failed = await algo.get(person, made.id);
    expect(failed).toMatchObject({ status: 'failed', state: 'order_failed', filledQty: '0', childrenEmitted: 0, nextSliceIndex: 1 });
    expect(failed.failure).toBe(`INTAFACED stopped routing new orders to ${SYM}`);
    expect(await openOrders()).toEqual([]);
    // Final: later passes send nothing and leave it failed.
    clock += 5 * MINUTE;
    expect(await algo.tick()).toEqual({ sent: 0 });
    expect(await algo.get(person, made.id)).toMatchObject({ status: 'failed', childrenEmitted: 0 });
  });

  it('a cancel while a slice our own door refuses is sending ends cancelled, not cancelling for good', async () => {
    await approveAgent();
    const made = await algo.create(person, twap(), 'DE');
    await stopRouting();
    const send = spot.sendAsAgent.bind(spot);
    spot.sendAsAgent = async (row, intent) => {
      expect(await algo.cancel(person, made.id)).toMatchObject({ status: 'cancelling', state: 'canceled' });
      return send(row, intent);
    };
    expect(await algo.tick()).toEqual({ sent: 1 });
    expect(await algo.get(person, made.id)).toMatchObject({ status: 'cancelled', state: 'canceled', childrenEmitted: 0, filledQty: '0' });
    expect(await openOrders()).toEqual([]);
  });
});
