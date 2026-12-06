import { AsyncLocalStorage } from 'node:async_hooks';
import type http from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { keccak256, toHex, type TypedDataDefinition } from 'viem';
import { privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import { formatAmount, parseAmount } from '@intafaced/ledger-client/money';
import type { PlaceUserOrderIntent, PreparedVenueAction, UserVenueAccount } from '@intafaced/venue-contracts';
import { seedTestVenue, startTestVenueServer, type TestVenueSimulator } from '@intafaced/venue-sim';
import { HttpUserVenue } from './http-user-venue.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { MemoryFreezeRead } from '../quant/live-run/ports.js';
import { InMemorySpotConditionalStore } from './spot-conditional-store.js';
import { SPOT_ENGINE_LABEL, SpotConditionalError, VenueSpotConditionals, spotKeys, spotStopRestsOn } from './spot-conditionals.js';
import { UserVenueDoor } from './user-venue-door.js';
import { MemoryVenueListingStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';

// J-cex-spot-08 in svc-trade: conditional spot orders on the person's own venue account, against the TEST venue simulator
// over HTTP. The venue holds the funds and the locks; nothing here is posted. Every figure is TEST. Each test lists a
// TEST spot market of its own, so its book and its last trade are only what the test puts there.

const a = parseAmount;
const f = formatAmount;
const USER = '11111111-1111-4111-8111-11111111c508';
const person = {
  sub: USER,
  userId: USER,
  sid: '33333333-3333-4333-8333-3333333333c8',
  scopes: ['trade:read', 'trade:write'],
  tier: 'basic',
  mfa: false,
  expiresAt: new Date(Date.now() + 600_000),
} as Principal;
const wallet = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade spot conditionals')));
const owner = wallet.address.toLowerCase();
const BUILDER = '0x00000000000000000000000000000000000000b3';
const REGION = 'DE';
const SEED = 'intafaced unit TEST spot conditional seed';
const trader = (name: string) => privateKeyToAccount(keccak256(toHex(`intafaced TEST spot conditional trader ${name}`)));

async function refused(p: Promise<unknown>): Promise<SpotConditionalError> {
  try {
    await p;
  } catch (err) {
    if (err instanceof SpotConditionalError) return err;
    throw err;
  }
  throw new Error('expected a SpotConditionalError');
}

describe('conditional spot orders on the venue (J-cex-spot-08)', { timeout: 60_000 }, () => {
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
  let actions: InMemoryPreparedActionStore;
  let listings: MemoryVenueListingStore;
  let store: InMemorySpotConditionalStore;
  let s: VenueSpotConditionals;
  let freeze: MemoryFreezeRead;
  let n = 0;
  /** How far the door's clock runs ahead of the venue's (so the signed close's nonce window passes). */
  let doorAhead = 0;
  const id = (tag: string) => `${tag}-${(n += 1)}`;
  let SYM = '';
  let BASE = '';
  const engine = () =>
    new VenueSpotConditionals({ door, store, keySeed: SEED, liveTier: async () => 'basic', freeze, now: () => new Date() });

  const account = (who = owner): UserVenueAccount => ({ venueId, owner: who, subAccount: null });
  const balance = async (asset: string, who = owner) =>
    (await sim.balances(account(who))).value.find((b) => b.asset === asset) ?? { free: a('0'), locked: a('0') };
  const order = async (key: string) => (await door.orderByKey(person, key)).order;
  const fillsOf = async (cloid: string | null) =>
    (await sim.fills(account(), new Date(0))).value.filter((x) => x.venueClientOrderId === cloid);

  /** The person's wallet signs and the door sends. */
  async function signAndSend(prepared: { actionKey: string; prepared: PreparedVenueAction }) {
    const t = prepared.prepared.typedData as TypedDataDefinition;
    const signature = await wallet.signTypedData(t);
    return door.submit(person, prepared.actionKey, { digest: prepared.prepared.digest, signature, signedBy: owner });
  }

  /** Another TEST trader acts on the venue directly with their own key (no builder fee: they are not our customer). */
  async function outside(
    key: PrivateKeyAccount,
    intent: Omit<PlaceUserOrderIntent, 'kind' | 'builderFee' | 'reduceOnly' | 'clientOrderKey'>,
  ) {
    const who = key.address.toLowerCase();
    const prepared = await sim.prepare(
      account(who),
      { role: 'owner', address: who },
      {
        kind: 'place_order',
        reduceOnly: false,
        builderFee: null,
        clientOrderKey: `order:${who}:${id('o')}`,
        ...intent,
      },
    );
    const signature = await key.signTypedData(prepared.typedData as TypedDataDefinition);
    return sim.submit(prepared, { digest: prepared.digest, signature, signedBy: who });
  }

  const seller = trader('seller');
  const buyer = trader('buyer');
  /** One TEST print at `price`: the last trade a stop here is judged on. */
  async function printAt(price: string) {
    await outside(seller, { symbol: SYM, side: 'sell', type: 'limit', amount: a('0.1'), price: a(price), timeInForce: 'GTC' });
    await outside(buyer, { symbol: SYM, side: 'buy', type: 'limit', amount: a('0.1'), price: a(price), timeInForce: 'IOC' });
  }

  beforeEach(async () => {
    BASE = `SC${(n += 1)}X`;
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
      store: (actions = new InMemoryPreparedActionStore()),
      stepUp: { check: async () => ({ ok: true }) } as never,
      builder: { address: BUILDER, feeBps: a('1') },
      listings: new StoreVenueRoutingGate(listings),
      ordersPageMax: 100,
      slippageCapBps: 500,
      closeSlippageBps: 1000,
      spreadLimitBps: 5000,
      now: () => new Date(Date.now() + doorAhead),
    } as never);
    doorAhead = 0;
    freeze = new MemoryFreezeRead();
    store = new InMemorySpotConditionalStore();
    s = engine();
    for (const [who, asset] of [
      [owner, BASE],
      [owner, 'USDC'],
      [seller.address.toLowerCase(), BASE],
      [buyer.address.toLowerCase(), 'USDC'],
    ] as const)
      sim.deposit(account(who), asset, a(asset === 'USDC' ? '100000' : '10'), `chain:spot-cond:${id('d')}`);
    // The person approves our builder fee (a spot sell carries it) and, once, the spot-order key.
    await signAndSend(
      await door.prepare(person, {
        owner,
        signer: { role: 'owner', address: owner },
        intent: { kind: 'approve_builder_fee', builder: BUILDER, maxFeeBps: a('5') },
        actionKey: `builder-fee:${owner}:${id('fee')}`,
      }),
    );
    await printAt('100');
  });

  async function approveAgent() {
    if ((await s.agent(person, owner)).approved) return;
    expect((await signAndSend(await s.prepareAgent(person, owner))).outcome).toMatchObject({ accepted: true });
  }

  const req = (over: Record<string, unknown>) => ({ owner, symbol: SYM, side: 'sell', quantity: '1', clientOrderId: id('c'), ...over });

  it('reads whether the venue holds a stop on spot from the market’s own declaration', () => {
    expect(spotStopRestsOn({ kind: 'spot', triggerSources: [] })).toBe('engine');
    expect(spotStopRestsOn({ kind: 'spot', triggerSources: undefined })).toBe('engine');
    expect(spotStopRestsOn({ kind: 'spot', triggerSources: ['last'] })).toBe('venue');
    expect(spotStopRestsOn({ kind: 'perpetual', triggerSources: ['last'] })).toBe('engine');
  });

  it('a stop-limit needs the agent permission, runs on our engine locking nothing, and a cancel leaves nothing locked', async () => {
    expect(await refused(s.create(person, req({ kind: 'stop_limit', triggerPrice: '95', limitPrice: '94' }), REGION))).toMatchObject({
      code: 'trade.spot_agent_unapproved',
      status: 409,
    });
    await approveAgent();
    const before = await balance(BASE);
    const made = await s.create(person, req({ kind: 'stop_limit', triggerPrice: '95', limitPrice: '94' }), REGION);
    if (made.restsOn !== 'engine') throw new Error('expected the engine');
    expect(made.conditional).toMatchObject({
      kind: 'stop_limit',
      status: 'armed',
      label: SPOT_ENGINE_LABEL,
      triggerPrice: '95',
      limitPrice: '94',
      referencePrice: '100',
    });
    expect(made.conditional.legs).toEqual([expect.objectContaining({ role: 'stop', restsOn: 'engine', status: 'armed', locked: null })]);
    // Nothing locked at the venue, and nothing on the book.
    expect(await balance(BASE)).toEqual(before);
    expect((await sim.openOrders(account())).value.filter((o) => o.symbol === SYM)).toEqual([]);
    const cancelled = await s.cancel(person, made.conditional.id);
    expect(cancelled).toMatchObject({ status: 'cancelled' });
    expect(await balance(BASE)).toEqual(before);
    await s.tick();
    await expect(door.orderByKey(person, spotKeys.fire(store.rows.get(made.conditional.id)!))).rejects.toThrow();
  });

  it('refuses a blank trigger with a typed reason in words and holds nothing; and a trigger already crossed', async () => {
    await approveAgent();
    const blank = await refused(s.create(person, req({ kind: 'stop_limit', limitPrice: '94' }), REGION));
    expect(blank).toMatchObject({ code: 'trade.spot_conditional_trigger_missing', status: 400 });
    expect(blank.message).toBe(
      'A stop-limit needs a trigger price: it is the price that sets it off. Nothing was placed and nothing is held.',
    );
    expect(await refused(s.create(person, req({ kind: 'stop_market', triggerPrice: '' }), REGION))).toMatchObject({
      code: 'trade.spot_conditional_trigger_missing',
    });
    expect(await refused(s.create(person, req({ kind: 'stop_market', triggerPrice: '101' }), REGION))).toMatchObject({
      code: 'trade.spot_conditional_wrong_side',
    });
    expect(await refused(s.create(person, req({ kind: 'stop_market', triggerPrice: '95', limitPrice: '94' }), REGION))).toMatchObject({
      code: 'trade.spot_conditional_field_unsupported',
    });
    expect(store.rows.size).toBe(0);
    expect((await balance(BASE)).locked).toBe(a('0'));
  });

  it('a crossed stop is sent once, signed by the agent key under its business key, even with two workers and a crash after the claim', async () => {
    await approveAgent();
    const made = await s.create(person, req({ kind: 'stop_limit', triggerPrice: '95', limitPrice: '94' }), REGION);
    if (made.restsOn !== 'engine') throw new Error('expected the engine');
    const row = store.rows.get(made.conditional.id)!;
    await printAt('94.5');
    // A worker claims it and stops before it sends: the claim stays `firing`.
    expect(await store.move(row.id, 'armed', 'firing', new Date())).toBe(true);
    const other = engine();
    await Promise.all([s.tick(), other.tick()]);
    await s.tick();
    const sent = await order(spotKeys.fire(row));
    expect(sent).toMatchObject({ side: 'sell', type: 'limit', timeInForce: 'GTC', status: 'open' });
    expect(sent!.price).toBe(a('94'));
    expect(sent!.amount).toBe(a('1'));
    // One order of the person's on the venue: the stop's limit, locking exactly its size.
    expect((await sim.openOrders(account())).value.filter((o) => o.symbol === SYM).map((o) => o.venueClientOrderId)).toEqual([
      sent!.venueClientOrderId,
    ]);
    expect((await balance(BASE)).locked).toBe(a('1'));
    expect(store.rows.get(row.id)).toMatchObject({ status: 'fired' });
    // The person cancels it: the resting limit is cancelled on the venue and its lock released.
    const view = await s.cancel(person, row.id);
    expect(view.legs[0]).toMatchObject({ role: 'stop', status: 'cancelled', locked: '0' });
    expect(await order(spotKeys.fire(row))).toMatchObject({ status: 'canceled' });
    expect((await balance(BASE)).locked).toBe(a('0'));
  });

  it('a stop-market fires as one IOC sell at the owner’s protection; a frozen account gets no order and the stop fails in words', async () => {
    await approveAgent();
    // A bid for the print at 94 and the stop's whole sell: nothing of it is left for the next print.
    await outside(buyer, { symbol: SYM, side: 'buy', type: 'limit', amount: a('1.1'), price: a('94'), timeInForce: 'GTC' });
    const made = await s.create(person, req({ kind: 'stop_market', triggerPrice: '95' }), REGION);
    if (made.restsOn !== 'engine') throw new Error('expected the engine');
    await printAt('94');
    await s.tick();
    const row = store.rows.get(made.conditional.id)!;
    const sent = await order(spotKeys.fire(row));
    expect(sent).toMatchObject({ side: 'sell', type: 'market', status: 'filled' });
    expect(row.status).toBe('fired');

    const frozen = await s.create(person, req({ kind: 'stop_market', triggerPrice: '93' }), REGION);
    if (frozen.restsOn !== 'engine') throw new Error('expected the engine');
    freeze.frozenUsers.add(USER);
    await printAt('92');
    await s.tick();
    expect(store.rows.get(frozen.conditional.id)).toMatchObject({
      status: 'failed',
      failure: 'your account is frozen, so our engine sent no order',
    });
    expect(await door.stored(person, spotKeys.fire(store.rows.get(frozen.conditional.id)!))).toBeNull();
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
  const ROUTING_STOPPED = () => `INTAFACED stopped routing new orders to ${SYM}`;

  it('a stop our own door refuses (routing stopped) fails with the reason in words, sends nothing and can be cleared', async () => {
    await approveAgent();
    const made = await s.create(person, req({ kind: 'stop_limit', triggerPrice: '95', limitPrice: '94' }), REGION);
    if (made.restsOn !== 'engine') throw new Error('expected the engine');
    await stopRouting();
    await printAt('94.5');
    await s.tick();
    const row = store.rows.get(made.conditional.id)!;
    expect(row).toMatchObject({ status: 'failed', failure: ROUTING_STOPPED() });
    // Nothing was prepared or sent under the stop's key, and nothing of the person's rests or is locked.
    expect(await door.stored(person, spotKeys.fire(row))).toBeNull();
    expect((await sim.openOrders(account())).value.filter((o) => o.symbol === SYM)).toEqual([]);
    expect((await balance(BASE)).locked).toBe(a('0'));
    // It is no longer live: the next pass leaves it, and a cancel answers that it is final, not "already firing".
    await s.tick();
    expect(store.rows.get(row.id)).toMatchObject({ status: 'failed' });
    const view = (await s.list(person, owner)).find((c) => c.id === row.id)!;
    expect(view.legs[0]).toMatchObject({ role: 'stop', status: 'failed' });
    expect(await refused(s.cancel(person, row.id))).toMatchObject({ code: 'trade.spot_conditional_final', status: 409 });
  });

  it('a stop-market with no bid to bound it fails with the reason in words instead of staying triggered', async () => {
    await approveAgent();
    const made = await s.create(person, req({ kind: 'stop_market', triggerPrice: '95' }), REGION);
    if (made.restsOn !== 'engine') throw new Error('expected the engine');
    // The print at 94 takes the only bid there is: the stop crosses on a book with no bid to bound a market sell.
    await printAt('94');
    await s.tick();
    const row = store.rows.get(made.conditional.id)!;
    expect(row).toMatchObject({
      status: 'failed',
      failure: `${SYM} has no bid on the venue to bound a market sell by the price protection; place a limit order`,
    });
    expect(await door.stored(person, spotKeys.fire(row))).toBeNull();
  });

  it('an OCO whose stop loss our own door refuses keeps its take profit resting, fails in words, and a cancel takes the take profit down', async () => {
    await approveAgent();
    const made = await s.create(person, req({ kind: 'oco', takeProfitPrice: '110', triggerPrice: '95' }), REGION);
    if (made.restsOn !== 'engine') throw new Error('expected the engine');
    const row = store.rows.get(made.conditional.id)!;
    expect((await balance(BASE)).locked).toBe(a('1'));
    // A resting bid below the print: the stop loss would have a price to be bounded by, so routing alone refuses it.
    await outside(buyer, { symbol: SYM, side: 'buy', type: 'limit', amount: a('1'), price: a('93'), timeInForce: 'GTC' });
    await stopRouting();
    await printAt('94');
    await s.tick();
    expect(store.rows.get(row.id)).toMatchObject({
      status: 'failed',
      failure: `${ROUTING_STOPPED()}; the take profit was left resting`,
    });
    // The take profit was never cancelled: one of the two still protects the position, on its one venue lock.
    expect(await order(spotKeys.leg(row, 'tp'))).toMatchObject({ status: 'open', amount: a('1'), price: a('110') });
    expect((await balance(BASE)).locked).toBe(a('1'));
    expect(await door.stored(person, spotKeys.fire(row))).toBeNull();
    const failed = (await s.list(person, owner)).find((c) => c.id === row.id)!;
    expect(failed.legs).toEqual([
      expect.objectContaining({ role: 'take_profit', status: 'open' }),
      expect.objectContaining({ role: 'stop_loss', status: 'failed' }),
    ]);
    // The person clears it: the take profit is cancelled on the venue and its lock released.
    const cleared = await s.cancel(person, row.id);
    expect(cleared.legs[0]).toMatchObject({ role: 'take_profit', status: 'cancelled', locked: '0' });
    expect(await order(spotKeys.leg(row, 'tp'))).toMatchObject({ status: 'canceled' });
    expect((await balance(BASE)).locked).toBe(a('0'));
  });

  it('a sell OCO rests its take profit on one venue lock; a replay is the same group; a full take-profit fill cancels the stop loss once', async () => {
    await approveAgent();
    const body = req({ kind: 'oco', takeProfitPrice: '110', triggerPrice: '95' });
    const made = await s.create(person, body, REGION);
    if (made.restsOn !== 'engine') throw new Error('expected the engine');
    expect(made.conditional).toMatchObject({ kind: 'oco', status: 'open', label: SPOT_ENGINE_LABEL });
    const [tp, sl] = made.conditional.legs;
    expect(tp).toMatchObject({ role: 'take_profit', restsOn: 'venue', status: 'open', locked: '1', lockedAsset: BASE, signedBy: 'agent' });
    expect(sl).toMatchObject({ role: 'stop_loss', restsOn: 'engine', status: 'armed', triggerPrice: '95', locked: null });
    // One venue lock: the take profit's, of the base.
    expect((await balance(BASE)).locked).toBe(a('1'));
    expect((await sim.openOrders(account())).value.filter((o) => o.symbol === SYM)).toHaveLength(1);
    // The same client id again: the same group, nothing new on the venue.
    const again = await s.create(person, body, REGION);
    if (again.restsOn !== 'engine') throw new Error('expected the engine');
    expect(again).toMatchObject({ reused: true, conditional: { id: made.conditional.id } });
    expect((await sim.openOrders(account())).value.filter((o) => o.symbol === SYM)).toHaveLength(1);
    expect(await refused(s.create(person, { ...body, takeProfitPrice: '111' }, REGION))).toMatchObject({
      code: 'trade.spot_conditional_key_reused',
    });
    // A buyer takes the whole take profit: the engine ends the stop loss, once; nothing stays locked.
    await outside(buyer, { symbol: SYM, side: 'buy', type: 'limit', amount: a('1'), price: a('110'), timeInForce: 'IOC' });
    await s.tick();
    await s.tick();
    expect(store.rows.get(made.conditional.id)).toMatchObject({ status: 'filled' });
    expect((await balance(BASE)).locked).toBe(a('0'));
    // The stop loss never fires now, even crossed.
    await printAt('90');
    await s.tick();
    expect(await door.stored(person, spotKeys.fire(store.rows.get(made.conditional.id)!))).toBeNull();
  });

  it('an engine pass that runs while the person’s OCO is being placed leaves its take profit to that request (#9113)', async () => {
    await approveAgent();
    // The engine's pass starts the moment the new OCO is stored, before the request sends its take profit. Any venue
    // send the pass makes is held open, so a pass that took the take profit's key would still hold it when the request
    // sends: the race the failing run hit, every time.
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    let passSending!: () => void;
    const passSent = new Promise<void>((r) => (passSending = r));
    let pass: Promise<unknown> = Promise.resolve();
    const inPass = new AsyncLocalStorage<true>();
    const venue = await door.venue();
    const submit = venue.submit.bind(venue);
    venue.submit = async (...x: Parameters<typeof submit>) => {
      if (inPass.getStore()) {
        passSending();
        await held;
      }
      return submit(...x);
    };
    const createOnce = store.createOnce.bind(store);
    store.createOnce = async (row) => {
      const stored = await createOnce(row);
      pass = inPass.run(true, () => s.tick());
      await Promise.race([passSent, pass]);
      return stored;
    };
    try {
      const made = await s.create(person, req({ kind: 'oco', takeProfitPrice: '110', triggerPrice: '95' }), REGION);
      if (made.restsOn !== 'engine') throw new Error('expected the engine');
      expect(made.conditional).toMatchObject({ kind: 'oco', status: 'open' });
      expect(made.conditional.legs[0]).toMatchObject({ role: 'take_profit', status: 'open', locked: '1' });
    } finally {
      release();
      await pass;
      venue.submit = submit;
    }
    expect((await sim.openOrders(account())).value.filter((o) => o.symbol === SYM)).toHaveLength(1);
    expect((await balance(BASE)).locked).toBe(a('1'));
  });

  it('a partial take-profit fill keeps the remaining lock for the remaining leg, and a cancel releases exactly that', async () => {
    await approveAgent();
    const made = await s.create(person, req({ kind: 'oco', takeProfitPrice: '110', triggerPrice: '95' }), REGION);
    if (made.restsOn !== 'engine') throw new Error('expected the engine');
    await outside(buyer, { symbol: SYM, side: 'buy', type: 'limit', amount: a('0.4'), price: a('110'), timeInForce: 'IOC' });
    await s.tick();
    const [listed] = await s.list(person, owner);
    expect(listed).toMatchObject({ status: 'open' });
    expect(listed!.legs[0]).toMatchObject({ role: 'take_profit', status: 'partially_filled', filled: '0.4', locked: '0.6' });
    expect(listed!.legs[1]).toMatchObject({ role: 'stop_loss', status: 'armed', quantity: '0.6' });
    expect((await balance(BASE)).locked).toBe(a('0.6'));
    const free = (await balance(BASE)).free;
    expect(await s.cancel(person, made.conditional.id)).toMatchObject({ status: 'cancelled' });
    expect((await balance(BASE)).locked).toBe(a('0'));
    expect((await balance(BASE)).free).toBe(free + a('0.6'));
  });

  it('a crossed stop loss first cancels the take profit, releasing its lock, then sells what the take profit did not', async () => {
    await approveAgent();
    await outside(buyer, { symbol: SYM, side: 'buy', type: 'limit', amount: a('2'), price: a('94'), timeInForce: 'GTC' });
    const made = await s.create(person, req({ kind: 'oco', takeProfitPrice: '110', triggerPrice: '95' }), REGION);
    if (made.restsOn !== 'engine') throw new Error('expected the engine');
    await printAt('94');
    await s.tick();
    const row = store.rows.get(made.conditional.id)!;
    expect(row.status).toBe('fired');
    expect(await order(spotKeys.leg(row, 'tp'))).toMatchObject({ status: 'canceled', locked: a('0') });
    const sl = await order(spotKeys.fire(row));
    expect(sl).toMatchObject({ side: 'sell', type: 'market', status: 'filled' });
    expect(sl!.filled).toBe(a('1'));
    expect((await balance(BASE)).locked).toBe(a('0'));
    expect(await fillsOf(sl!.venueClientOrderId)).not.toHaveLength(0);
  });

  it('refuses a buy OCO with no stop-loss limit, and legs out of order, in words; nothing stored', async () => {
    await approveAgent();
    const noLimit = await refused(s.create(person, req({ kind: 'oco', side: 'buy', takeProfitPrice: '90', triggerPrice: '105' }), REGION));
    expect(noLimit).toMatchObject({ code: 'trade.oco_stop_limit_missing' });
    expect(noLimit.message).toBe('A buy stop loss needs a stop-loss limit: the most you will pay when it fires. Nothing was placed.');
    const outOfOrder = await refused(s.create(person, req({ kind: 'oco', takeProfitPrice: '95', triggerPrice: '110' }), REGION));
    expect(outOfOrder).toMatchObject({ code: 'trade.oco_legs_out_of_order' });
    expect(outOfOrder.message).toBe('The take-profit price must be above the stop-loss trigger: 95 is not above 110. Nothing was placed.');
    expect(
      await refused(
        s.create(person, req({ kind: 'oco', side: 'buy', takeProfitPrice: '90', triggerPrice: '105', limitPrice: '104' }), REGION),
      ),
    ).toMatchObject({ code: 'trade.oco_legs_out_of_order' });
    expect(store.rows.size).toBe(0);
  });

  it('prices the take profit as maker and the stop loss as taker from the published schedule', async () => {
    const review = await s.review(person, req({ kind: 'oco', takeProfitPrice: '110', triggerPrice: '95', limitPrice: '94' }));
    const market = (await sim.markets(null)).value.find((m) => m.symbol === SYM)!;
    if (!market.makerFeeBps.known || !market.takerFeeBps.known) throw new Error('TEST market publishes its fees');
    expect(review.legs).toEqual([
      expect.objectContaining({ role: 'take_profit', liquidity: 'maker', venueFeeBps: f(market.makerFeeBps.value), builderFeeBps: '1' }),
      expect.objectContaining({ role: 'stop_loss', liquidity: 'taker', venueFeeBps: f(market.takerFeeBps.value), builderFeeBps: '1' }),
    ]);
    // 1 at 110 sold: (1 + 1) bps of 110 USDC; 1 at 94: (3.5 + 1) bps of 94.
    expect(review.legs[0]).toMatchObject({ estimatedFee: '0.022', feeAsset: 'USDC' });
    expect(review.legs[1]).toMatchObject({ estimatedFee: '0.0423', feeAsset: 'USDC' });
  });

  it('a bracket: an entry that fills nothing places no exit; a resting entry waits and a cancel places none; a filled one locks what it received behind the pair', async () => {
    await approveAgent();
    // IOC at 99 meets nothing (no ask there): no exit.
    const ioc = await s.create(
      person,
      req({ kind: 'bracket', side: 'buy', entryPrice: '99', entryTif: 'IOC', takeProfitPrice: '110', triggerPrice: '95' }),
      REGION,
    );
    if (ioc.restsOn !== 'engine' || !ioc.entry) throw new Error('expected an entry to sign');
    expect((await signAndSend(ioc.entry)).outcome).toMatchObject({ accepted: true });
    await s.tick();
    const iocRow = store.rows.get(ioc.conditional.id)!;
    expect(iocRow).toMatchObject({ status: 'cancelled', cancelReason: 'entry_filled_nothing' });
    expect(await door.stored(person, spotKeys.leg(iocRow, 'tp'))).toBeNull();

    // A resting GTC entry waits; the cancel cancels it on the venue, and no exit is placed.
    const rest = await s.create(
      person,
      req({ kind: 'bracket', side: 'buy', entryPrice: '98', takeProfitPrice: '110', triggerPrice: '95' }),
      REGION,
    );
    if (rest.restsOn !== 'engine' || !rest.entry) throw new Error('expected an entry to sign');
    await signAndSend(rest.entry);
    await s.tick();
    const restRow = store.rows.get(rest.conditional.id)!;
    expect(restRow.status).toBe('entry');
    expect(await order(spotKeys.leg(restRow, 'entry'))).toMatchObject({ status: 'open' });
    expect(await s.cancel(person, rest.conditional.id)).toMatchObject({ status: 'cancelled' });
    expect(await order(spotKeys.leg(restRow, 'entry'))).toMatchObject({ status: 'canceled' });
    expect(await door.stored(person, spotKeys.leg(restRow, 'tp'))).toBeNull();
    expect((await balance('USDC')).locked).toBe(a('0'));

    // An entry that fills: the coins it received, net of the fee it paid in them, behind one OCO exit pair.
    await outside(seller, { symbol: SYM, side: 'sell', type: 'limit', amount: a('1'), price: a('100'), timeInForce: 'GTC' });
    const lockedBefore = (await balance(BASE)).locked;
    const filled = await s.create(
      person,
      req({ kind: 'bracket', side: 'buy', entryPrice: '100', entryTif: 'IOC', takeProfitPrice: '110', triggerPrice: '95' }),
      REGION,
    );
    if (filled.restsOn !== 'engine' || !filled.entry) throw new Error('expected an entry to sign');
    await signAndSend(filled.entry);
    await s.tick();
    const row = store.rows.get(filled.conditional.id)!;
    expect(row.status).toBe('open');
    const entry = await order(spotKeys.leg(row, 'entry'));
    const fees = (await fillsOf(entry!.venueClientOrderId)).reduce((sum, x) => sum + x.venueFee + x.builderFee, 0n);
    const received = entry!.filled - fees - ((entry!.filled - fees) % a('0.001'));
    expect(row.exitQuantity).toBe(received);
    const tp = await order(spotKeys.leg(row, 'tp'));
    expect(tp).toMatchObject({ side: 'sell', status: 'open' });
    expect(tp!.amount).toBe(received);
    expect((await balance(BASE)).locked - lockedBefore).toBe(received);
  });

  it('a linked close is listed linked to its entry, cancelled with it, and placed when the entry fills', async () => {
    await approveAgent();
    const made = await s.create(person, req({ kind: 'oto', side: 'buy', entryPrice: '98', closePrice: '105' }), REGION);
    if (made.restsOn !== 'engine' || !made.entry) throw new Error('expected an entry to sign');
    await signAndSend(made.entry);
    await s.tick();
    const [listed] = await s.list(person, owner);
    expect(listed!.legs.map((l) => [l.role, l.status, l.linkedTo])).toEqual([
      ['entry', 'open', null],
      ['close', 'waiting', 'entry'],
    ]);
    await s.cancel(person, made.conditional.id);
    const row = store.rows.get(made.conditional.id)!;
    expect(row.status).toBe('cancelled');
    expect(await order(spotKeys.leg(row, 'entry'))).toMatchObject({ status: 'canceled' });
    expect(await door.stored(person, spotKeys.leg(row, 'close'))).toBeNull();

    await outside(seller, { symbol: SYM, side: 'sell', type: 'limit', amount: a('1'), price: a('100'), timeInForce: 'GTC' });
    const fills = await s.create(person, req({ kind: 'oto', side: 'buy', entryPrice: '100', entryTif: 'IOC', closePrice: '105' }), REGION);
    if (fills.restsOn !== 'engine' || !fills.entry) throw new Error('expected an entry to sign');
    await signAndSend(fills.entry);
    await s.tick();
    const placed = store.rows.get(fills.conditional.id)!;
    expect(placed.status).toBe('fired');
    expect(await order(spotKeys.leg(placed, 'close'))).toMatchObject({ side: 'sell', type: 'limit', status: 'open' });
  });

  it('modifies a live stop’s trigger, judged as a new one', async () => {
    await approveAgent();
    const made = await s.create(person, req({ kind: 'stop_market', triggerPrice: '95' }), REGION);
    if (made.restsOn !== 'engine') throw new Error('expected the engine');
    expect(await s.modify(person, made.conditional.id, { triggerPrice: '96' })).toMatchObject({ triggerPrice: '96', status: 'armed' });
    expect(await refused(s.modify(person, made.conditional.id, { triggerPrice: '101' }))).toMatchObject({
      code: 'trade.spot_conditional_wrong_side',
    });
    expect(store.rows.get(made.conditional.id)!.triggerPrice).toBe(a('96'));
  });

  it("on a venue whose trades a session key signs, an entry and a stop the venue holds are prepared for the person's session key", async () => {
    await approveAgent();
    // The person's trading session key, approved on the venue by their wallet (as session-key.ts starts one).
    const session = privateKeyToAccount(keccak256(toHex(`intafaced TEST spot conditional session ${id('k')}`)));
    const agent = session.address.toLowerCase();
    const approve = await door.prepare(person, {
      owner,
      signer: { role: 'owner', address: owner },
      intent: { kind: 'approve_agent', agentAddress: agent, agentName: 'desk', validUntil: null },
      actionKey: `agent-approve:${USER}:${id('a')}`,
    });
    expect((await signAndSend(approve)).outcome).toMatchObject({ accepted: true });
    const signer = { role: 'agent', address: agent } as const;

    // A bracket's entry is the person's own order: the session key signs it, and the venue takes it.
    const made = await s.create(
      person,
      req({ kind: 'bracket', side: 'buy', entryPrice: '98', takeProfitPrice: '110', triggerPrice: '95', signer }),
      REGION,
    );
    if (made.restsOn !== 'engine' || !made.entry) throw new Error('expected an entry to sign');
    expect(made.entry.prepared.signer).toEqual(signer);
    const t = made.entry.prepared.typedData as TypedDataDefinition;
    const signature = await session.signTypedData(t);
    const sent = await door.submit(person, made.entry.actionKey, { digest: made.entry.prepared.digest, signature, signedBy: agent });
    expect(sent.outcome).toMatchObject({ accepted: true, order: { status: 'open' } });

    // A stop the venue holds on spot (a market that judges stops on its last trade): its trigger order is the key's too.
    const asked: Array<{ signer: unknown }> = [];
    const venueOf = door.venue.bind(door);
    const holding = Object.create(door) as UserVenueDoor;
    holding.venue = async () => {
      const v = await venueOf();
      return {
        ...v,
        markets: async (acc: UserVenueAccount | null) => {
          const read = await v.markets(acc);
          return { ...read, value: read.value.map((m) => (m.symbol === SYM ? { ...m, triggerSources: ['last' as const] } : m)) };
        },
      } as typeof v;
    };
    holding.prepare = async (_p, request) => {
      asked.push({ signer: request.signer });
      return { actionKey: 'stop', prepared: {} as PreparedVenueAction, reused: false, signed: false, lastOutcome: null } as never;
    };
    const held = new VenueSpotConditionals({
      door: holding,
      store,
      keySeed: SEED,
      liveTier: async () => 'basic',
      freeze,
      now: () => new Date(),
    });
    expect((await held.create(person, req({ kind: 'stop_market', triggerPrice: '95', signer }), REGION)).restsOn).toBe('venue');
    expect(asked).toEqual([{ signer }]);

    // The wallet stays the default, and a signer that is neither is refused before anything is stored or prepared.
    expect((await held.create(person, req({ kind: 'stop_market', triggerPrice: '95' }), REGION)).restsOn).toBe('venue');
    expect(asked[1]).toEqual({ signer: { role: 'owner', address: owner } });
    const rows = store.rows.size;
    expect(
      await refused(
        s.create(person, req({ kind: 'stop_market', triggerPrice: '95', signer: { role: 'builder', address: agent } }), REGION),
      ),
    ).toMatchObject({ code: 'trade.spot_conditional_invalid', status: 400 });
    expect(store.rows.size).toBe(rows);
  });

  // J-cex-spot-03 #7: the venue offers no good-till-date; the owner chose that we build it.
  describe('good-till-date (J-cex-spot-03 #7)', () => {
    let clock = Date.now();
    const timed = () =>
      new VenueSpotConditionals({ door, store, keySeed: SEED, liveTier: async () => 'basic', freeze, now: () => new Date(clock) });
    beforeEach(() => {
      clock = Date.now();
    });

    it('needs an expiry in the future: a missing or past one is refused in words, and nothing is stored or prepared', async () => {
      await approveAgent();
      const g = timed();
      expect(await refused(g.create(person, req({ kind: 'gtd', side: 'buy', entryPrice: '98' }), REGION))).toMatchObject({
        code: 'trade.gtd_expiry_missing',
        status: 400,
      });
      const past = req({ kind: 'gtd', side: 'buy', entryPrice: '98', expireAt: new Date(clock - 60_000).toISOString() });
      const err = await refused(g.create(person, past, REGION));
      expect(err).toMatchObject({ code: 'trade.gtd_expiry_past', status: 400 });
      expect(err.message).toMatch(/pick a time in the future/);
      expect(store.rows.size).toBe(0);
      expect(await door.stored(person, spotKeys.leg({ owner, clientKey: past.clientOrderId as string }, 'entry'))).toBeNull();
      expect(
        await refused(
          g.create(
            person,
            req({ kind: 'oto', side: 'buy', entryPrice: '98', closePrice: '105', expireAt: new Date(clock + 60_000).toISOString() }),
            REGION,
          ),
        ),
      ).toMatchObject({ code: 'trade.spot_conditional_field_unsupported' });
    });

    it('rests as the person’s own limit, locking on the venue; at the expiry our engine cancels it once and the lock is released', async () => {
      await approveAgent();
      const g = timed();
      const before = await balance('USDC');
      const expireAt = new Date(clock + 60_000).toISOString();
      const made = await g.create(person, req({ kind: 'gtd', side: 'buy', entryPrice: '98', expireAt }), REGION);
      if (made.restsOn !== 'engine' || !made.entry) throw new Error('expected the person’s own order to sign');
      expect(made.conditional).toMatchObject({ kind: 'gtd', status: 'entry', expireAt, entryTif: 'GTC' });
      // The person's own wallet signs it: a good-till-cancelled limit on the venue, its lock the venue's.
      expect((await signAndSend(made.entry)).outcome).toMatchObject({ accepted: true });
      const row = store.rows.get(made.conditional.id)!;
      const key = spotKeys.leg(row, 'entry');
      expect(await order(key)).toMatchObject({ side: 'buy', type: 'limit', timeInForce: 'GTC', status: 'open' });
      expect((await balance('USDC')).locked - before.locked).toBe(a('98'));

      // Before the expiry it waits.
      await g.tick();
      expect(store.rows.get(row.id)!.status).toBe('entry');
      expect(await order(key)).toMatchObject({ status: 'open' });

      // At the expiry two workers pass at once: one claims it, the venue cancels it once, and it ends expired.
      clock += 61_000;
      await Promise.all([g.tick(), timed().tick()]);
      expect(store.rows.get(row.id)).toMatchObject({ status: 'expired', cancelReason: 'expired' });
      expect(await order(key)).toMatchObject({ status: 'canceled', filled: a('0') });
      expect((await balance('USDC')).locked).toBe(before.locked);
      expect((await balance('USDC')).free).toBe(before.free);
      const [listed] = (await g.list(person, owner)).filter((x) => x.id === row.id);
      expect(listed).toMatchObject({ status: 'expired', expireAt });
      expect(listed!.legs.map((l) => [l.role, l.status, l.signedBy])).toEqual([['entry', 'cancelled', 'wallet']]);
      // A later pass changes nothing: the order is final.
      await g.tick();
      expect(store.rows.get(row.id)!.status).toBe('expired');
    });

    it('under lagged cancel visibility (#12581), expiry still releases the lock immediately and orderByClientId settles on its own next poll', async () => {
      await approveAgent();
      const g = timed();
      const before = await balance('USDC');
      const expireAt = new Date(clock + 60_000).toISOString();
      const made = await g.create(person, req({ kind: 'gtd', side: 'buy', entryPrice: '98', expireAt }), REGION);
      if (made.restsOn !== 'engine' || !made.entry) throw new Error('expected the person’s own order to sign');
      expect((await signAndSend(made.entry)).outcome).toMatchObject({ accepted: true });
      const row = store.rows.get(made.conditional.id)!;
      const key = spotKeys.leg(row, 'entry');
      const openHere = async () => (await sim.openOrders(account())).value.filter((o) => o.symbol === SYM);
      const [resting] = await openHere();
      expect(resting?.venueClientOrderId).toBeTruthy();

      const prevLag = sim.switches.cancelVisibleNextPoll;
      sim.switches.cancelVisibleNextPoll = true;
      try {
        clock += 61_000;
        await g.tick();
        expect(store.rows.get(row.id)).toMatchObject({ status: 'expired', cancelReason: 'expired' });
        expect((await balance('USDC')).locked).toBe(before.locked);
        expect((await balance('USDC')).free).toBe(before.free);
        // openOrders lags by one poll; clearing it does not clear orderByClientId's own independent lag.
        expect(await openHere()).toHaveLength(1);
        expect(await openHere()).toHaveLength(0);
        expect((await order(key))?.status).toBe('open');
        expect(await order(key)).toMatchObject({ status: 'canceled', filled: a('0') });
        const [listed] = (await g.list(person, owner)).filter((x) => x.id === row.id);
        expect(listed).toMatchObject({ status: 'expired', expireAt });
        expect(listed!.legs.map((l) => [l.role, l.status, l.signedBy])).toEqual([['entry', 'cancelled', 'wallet']]);
        await g.tick();
        expect(store.rows.get(row.id)!.status).toBe('expired');
      } finally {
        sim.switches.cancelVisibleNextPoll = prevLag;
      }
    });

    it('one the venue fills before its expiry ends filled, and nothing is cancelled', async () => {
      await approveAgent();
      const g = timed();
      await outside(seller, { symbol: SYM, side: 'sell', type: 'limit', amount: a('1'), price: a('100'), timeInForce: 'GTC' });
      const made = await g.create(
        person,
        req({ kind: 'gtd', side: 'buy', entryPrice: '100', expireAt: new Date(clock + 60_000).toISOString() }),
        REGION,
      );
      if (made.restsOn !== 'engine' || !made.entry) throw new Error('expected the person’s own order to sign');
      await signAndSend(made.entry);
      await g.tick();
      const row = store.rows.get(made.conditional.id)!;
      expect(row.status).toBe('filled');
      expect(await order(spotKeys.leg(row, 'entry'))).toMatchObject({ status: 'filled' });
      expect(await door.stored(person, `cancel:${spotKeys.leg(row, 'entry')}`)).toBeNull();
    });
  });

  it('a stop the person moved after the pass read its rows is not fired at its old trigger and old limit', async () => {
    await approveAgent();
    const made = await s.create(person, req({ kind: 'stop_limit', triggerPrice: '95', limitPrice: '94' }), REGION);
    if (made.restsOn !== 'engine') throw new Error('expected the engine');
    const rowId = made.conditional.id;
    // The market falls to 95: the old trigger is crossed.
    await printAt('95');
    // The engine's pass reads its live rows; the person's modify (trigger 90, limit 89) commits right after that read,
    // before the pass claims this row (the pass does network reads per row in between).
    const realLive = store.live.bind(store);
    store.live = async () => {
      const snapshot = await realLive();
      expect(await s.modify(person, rowId, { triggerPrice: '90', limitPrice: '89' })).toMatchObject({
        triggerPrice: '90',
        status: 'armed',
      });
      return snapshot;
    };
    await s.tick();
    store.live = realLive;
    // Last trade 95 has not crossed the person's stop at 90: nothing may be sent.
    expect(store.rows.get(rowId)!.status).toBe('armed');
    const stored = await door.stored(person, spotKeys.fire(store.rows.get(rowId)!));
    expect(stored).toBeNull();
  });

  it('a linked close the person cancels while the engine is placing its close reads cancelling, then leaves no order resting on the venue', async () => {
    await approveAgent();
    await outside(seller, { symbol: SYM, side: 'sell', type: 'limit', amount: a('1'), price: a('100'), timeInForce: 'GTC' });
    const made = await s.create(person, req({ kind: 'oto', side: 'buy', entryPrice: '100', entryTif: 'IOC', closePrice: '105' }), REGION);
    if (made.restsOn !== 'engine' || !made.entry) throw new Error('expected an entry to sign');
    await signAndSend(made.entry);
    const rowId = made.conditional.id;
    // The entry filled; the engine's pass moves it to `placing` and starts sending the close. The person presses Cancel
    // while that send is on its way (after the row is `placing`, before the venue has the close).
    const realSend = s.sendAsAgent.bind(s);
    let cancelledView: unknown = null;
    s.sendAsAgent = (async (row: never, intent: never) => {
      const i = intent as { kind: string; clientOrderKey?: string };
      if (cancelledView === null && i.kind === 'place_order' && i.clientOrderKey?.endsWith(':close')) {
        cancelledView = await s.cancel(person, rowId);
      }
      return realSend(row, intent);
    }) as typeof s.sendAsAgent;
    await s.tick();
    s.sendAsAgent = realSend;
    await s.tick();
    const row = store.rows.get(rowId)!;
    const close = await order(spotKeys.leg(row, 'close'));
    // The person was told it is being cancelled while its close was on its way, and the engine's next pass finished it...
    expect(cancelledView).toMatchObject({ status: 'cancelling' });
    expect(row.status).toBe('cancelled');
    // ...so no close may rest on the venue for it (it locks the coins and can still sell them).
    expect(close?.status).not.toBe('open');
  });

  describe('a linked close whose close reached the venue with its answer lost (#13978)', () => {
    async function placedUnheard() {
      await approveAgent();
      await outside(seller, { symbol: SYM, side: 'sell', type: 'limit', amount: a('1'), price: a('100'), timeInForce: 'GTC' });
      const made = await s.create(person, req({ kind: 'oto', side: 'buy', entryPrice: '100', entryTif: 'IOC', closePrice: '105' }), REGION);
      if (made.restsOn !== 'engine' || !made.entry) throw new Error('expected an entry to sign');
      await signAndSend(made.entry);
      const realSend = s.sendAsAgent.bind(s);
      s.sendAsAgent = (async (row: never, intent: never) => {
        const i = intent as { kind: string; clientOrderKey?: string };
        if (i.kind === 'place_order' && i.clientOrderKey?.endsWith(':close')) {
          await realSend(row, intent);
          return { kind: 'pending' };
        }
        return realSend(row, intent);
      }) as typeof s.sendAsAgent;
      await s.tick();
      s.sendAsAgent = realSend;
      const rowId = made.conditional.id;
      expect(store.rows.get(rowId)!.status).toBe('placing');
      expect(await order(spotKeys.leg(store.rows.get(rowId)!, 'close'))).toMatchObject({ status: 'open' });
      return { rowId, realSend };
    }

    it('the person’s cancel cancels that close on the venue at once', async () => {
      const { rowId } = await placedUnheard();
      expect(await s.cancel(person, rowId)).toMatchObject({ status: 'cancelled' });
      expect((await order(spotKeys.leg(store.rows.get(rowId)!, 'close')))?.status).not.toBe('open');
    });

    it('a revoke cancels that close on the venue before the wallet removes the key', async () => {
      const { rowId } = await placedUnheard();
      await s.revokeAgent(person, owner);
      expect(store.rows.get(rowId)!.status).toBe('cancelled');
      expect((await order(spotKeys.leg(store.rows.get(rowId)!, 'close')))?.status).not.toBe('open');
    });

    it('a cancel between the close being prepared and sent waits for its answer, then cancels it (#13978)', async () => {
      await approveAgent();
      await outside(seller, { symbol: SYM, side: 'sell', type: 'limit', amount: a('1'), price: a('100'), timeInForce: 'GTC' });
      const made = await s.create(person, req({ kind: 'oto', side: 'buy', entryPrice: '100', entryTif: 'IOC', closePrice: '105' }), REGION);
      if (made.restsOn !== 'engine' || !made.entry) throw new Error('expected an entry to sign');
      await signAndSend(made.entry);
      const rowId = made.conditional.id;
      const realSubmit = door.submit.bind(door);
      let cancelled: unknown = null;
      door.submit = (async (...args: Parameters<typeof door.submit>) => {
        if (cancelled === null && String(args[1]).endsWith(':close')) {
          // The close is prepared under its key but not yet signed and sent: the person cancels now.
          expect((await door.orderByKey(person, spotKeys.leg(store.rows.get(rowId)!, 'close'))).state).toBe('not_sent');
          cancelled = await s.cancel(person, rowId);
          expect(store.rows.get(rowId)!.status).not.toBe('cancelled');
        }
        return realSubmit(...args);
      }) as typeof door.submit;
      await s.tick();
      door.submit = realSubmit;
      expect(cancelled).toMatchObject({ status: 'cancelling' });
      expect(store.rows.get(rowId)!.status).toBe('cancelled');
      expect((await order(spotKeys.leg(store.rows.get(rowId)!, 'close')))?.status).not.toBe('open');
    });

    it('a cancel the venue refuses while the close still rests keeps the row cancelling, never cancelled', async () => {
      const { rowId, realSend } = await placedUnheard();
      s.sendAsAgent = (async (row: never, intent: never) =>
        (intent as { kind: string }).kind === 'cancel_order'
          ? { kind: 'refused', detail: 'TEST: the venue no longer lists the agent key' }
          : realSend(row, intent)) as typeof s.sendAsAgent;
      expect(await s.cancel(person, rowId)).toMatchObject({ status: 'cancelling' });
      await s.tick();
      expect(store.rows.get(rowId)!.status).toBe('cancelling');
      s.sendAsAgent = realSend;
      await s.tick();
      expect(store.rows.get(rowId)!.status).toBe('cancelled');
      expect((await order(spotKeys.leg(store.rows.get(rowId)!, 'close')))?.status).not.toBe('open');
    });
  });

  it('a linked close whose close reached the venue with its answer lost, then frozen, leaves no order resting on the venue (#13978)', async () => {
    await approveAgent();
    await outside(seller, { symbol: SYM, side: 'sell', type: 'limit', amount: a('1'), price: a('100'), timeInForce: 'GTC' });
    const made = await s.create(person, req({ kind: 'oto', side: 'buy', entryPrice: '100', entryTif: 'IOC', closePrice: '105' }), REGION);
    if (made.restsOn !== 'engine' || !made.entry) throw new Error('expected an entry to sign');
    await signAndSend(made.entry);
    const rowId = made.conditional.id;
    // The close reaches the venue, but the engine never hears its answer: the row stays `placing`.
    const realSend = s.sendAsAgent.bind(s);
    s.sendAsAgent = (async (row: never, intent: never) => {
      const i = intent as { kind: string; clientOrderKey?: string };
      if (i.kind === 'place_order' && i.clientOrderKey?.endsWith(':close')) {
        await realSend(row, intent);
        return { kind: 'pending' };
      }
      return realSend(row, intent);
    }) as typeof s.sendAsAgent;
    await s.tick();
    s.sendAsAgent = realSend;
    expect(store.rows.get(rowId)!.status).toBe('placing');
    // The person freezes their account: the agent key stops, so the next pass's placement is refused before the venue.
    freeze.frozenUsers.add(USER);
    await s.applySelfFreeze(USER).catch(() => undefined);
    await s.tick();
    await s.applySelfFreeze(USER);
    const row = store.rows.get(rowId)!;
    expect(row.status).toBe('cancelled');
    expect((await order(spotKeys.leg(row, 'close')))?.status).not.toBe('open');
  });

  it.each([
    ['its cancel of the close', 'cancel_order'],
    ['the close it placed', 'place_order'],
  ] as const)(
    "a linked close cancelled while two engine passes run, the venue's answer to %s lost, leaves no order resting on the venue (#13978)",
    async (_what, lost) => {
      await approveAgent();
      await outside(seller, { symbol: SYM, side: 'sell', type: 'limit', amount: a('1'), price: a('100'), timeInForce: 'GTC' });
      const made = await s.create(person, req({ kind: 'oto', side: 'buy', entryPrice: '100', entryTif: 'IOC', closePrice: '105' }), REGION);
      if (made.restsOn !== 'engine' || !made.entry) throw new Error('expected an entry to sign');
      await signAndSend(made.entry);
      const rowId = made.conditional.id;
      // The close's status on the venue, or null while the venue holds nothing under its key.
      const closeOf = async () => (await order(spotKeys.leg(store.rows.get(rowId)!, 'close')).catch(() => null))?.status ?? null;
      // Whenever the row reads `cancelled`, no pass reads it again, so its close must not rest on the venue then.
      const neverCancelledWhileResting = async () => {
        if (store.rows.get(rowId)!.status === 'cancelled') expect(await closeOf()).not.toBe('open');
      };
      // Worker A's pass moves the row to `placing` and starts sending the close. Before the venue has it, the person
      // cancels and worker B runs a whole pass. Then the venue's answer to one close action, whichever worker sent it, is
      // lost: the action reaches the venue (a lost cancel never does: the close stays), but no worker hears its answer.
      const other = engine();
      let interleaved = false;
      let lostAnswers = 0;
      for (const worker of [s, other]) {
        const realSend = worker.sendAsAgent.bind(worker);
        worker.sendAsAgent = (async (row: never, intent: never) => {
          const i = intent as { kind: string; clientOrderKey?: string };
          const close = i.clientOrderKey?.endsWith(':close') === true;
          if (worker === s && !interleaved && i.kind === 'place_order' && close) {
            interleaved = true;
            await s.cancel(person, rowId);
            await other.tick();
            await neverCancelledWhileResting();
          }
          if (i.kind === lost && close && lostAnswers === 0 && (lost === 'cancel_order' || worker === s)) {
            if (lost === 'place_order') await realSend(row, intent);
            lostAnswers += 1;
            return { kind: 'pending' };
          }
          return realSend(row, intent);
        }) as typeof s.sendAsAgent;
      }
      await s.tick();
      expect(lostAnswers).toBe(1);
      await neverCancelledWhileResting();
      // Later passes, by either worker, finish the cancel on the venue.
      await other.tick();
      await s.tick();
      expect(await closeOf()).not.toBeNull();
      expect(await closeOf()).not.toBe('open');
      expect(store.rows.get(rowId)!.status).toBe('cancelled');
    },
  );

  describe('a linked close cancelled while its close is placing, with a second fault on top (#14007)', () => {
    /** A linked close whose entry filled; the close is next. */
    async function filledEntry() {
      await approveAgent();
      await outside(seller, { symbol: SYM, side: 'sell', type: 'limit', amount: a('1'), price: a('100'), timeInForce: 'GTC' });
      const made = await s.create(person, req({ kind: 'oto', side: 'buy', entryPrice: '100', entryTif: 'IOC', closePrice: '105' }), REGION);
      if (made.restsOn !== 'engine' || !made.entry) throw new Error('expected an entry to sign');
      await signAndSend(made.entry);
      return made.conditional.id;
    }
    const closeOf = async (rowId: string) => (await order(spotKeys.leg(store.rows.get(rowId)!, 'close')).catch(() => null))?.status ?? null;
    const isClose = (key: unknown) => String(key).endsWith(':close');

    it('1: a stopped key refuses worker B while worker A still holds the signer; A sends after B ended the row, its answer lost: nothing rests', async () => {
      const rowId = await filledEntry();
      const other = engine();
      const realSubmit = door.submit.bind(door);
      let interleaved = false;
      door.submit = (async (...args: Parameters<typeof door.submit>) => {
        if (!interleaved && isClose(args[1])) {
          interleaved = true;
          // Worker A holds the agent signer and the prepared close, and has not sent it. The person cancels and the key
          // is stopped (a revoke) before the wallet's venue revoke lands; worker B runs a whole pass.
          expect((await door.orderByKey(person, String(args[1]))).state).toBe('not_sent');
          await s.cancel(person, rowId);
          await other.revokeAgent(person, owner);
          await other.tick();
          // A now sends with the signer it already holds, and the venue's answer is lost.
          const sent = await realSubmit(...args);
          return { ...sent, outcome: { definite: false, reason: 'connection_lost' } };
        }
        return realSubmit(...args);
      }) as typeof door.submit;
      await s.tick();
      door.submit = realSubmit;
      expect(interleaved).toBe(true);
      await other.tick();
      await s.tick();
      expect(store.rows.get(rowId)!.status).toBe('cancelled');
      expect(await closeOf(rowId)).not.toBe('open');
    });

    it.each(['cancel', 'freeze'] as const)(
      "2: a crash after the close is signed and stored, before it is sent, then a %s: nothing is sent, the row reads cancelling until the close's nonce window closes, then cancelled",
      async (how) => {
        const rowId = await filledEntry();
        const realSign = actions.signOnce.bind(actions);
        let crashed = false;
        actions.signOnce = (async (...args: Parameters<typeof actions.signOnce>) => {
          const signed = await realSign(...args);
          if (!crashed && isClose(args[1])) {
            crashed = true;
            throw new Error('TEST: the worker stops after the signature is stored, before it is sent');
          }
          return signed;
        }) as typeof actions.signOnce;
        await s.tick();
        actions.signOnce = realSign;
        expect(crashed).toBe(true);
        expect(store.rows.get(rowId)!.status).toBe('placing');
        const closeKey = spotKeys.leg(store.rows.get(rowId)!, 'close');
        expect((await door.orderByKey(person, closeKey)).state).toBe('unknown');
        if (how === 'cancel') expect(await s.cancel(person, rowId)).toMatchObject({ status: 'cancelling' });
        else {
          freeze.frozenUsers.add(USER);
          await expect(s.applySelfFreeze(USER)).rejects.toThrow(/cancel pending/);
        }
        await s.tick();
        await s.tick();
        // A cancel never puts the signed close up: the venue holds no order under its key, and the row stays visible.
        expect((await door.orderByKey(person, closeKey)).state).toBe('unknown');
        expect(await closeOf(rowId)).toBeNull();
        expect(store.rows.get(rowId)!.status).toBe('cancelling');
        // Just inside the venue's nonce window (and our margin past it) the close could still land: it still waits.
        const expiresAtMs = (await actions.find(USER, closeKey))!.prepared.expiresAtMs!;
        expect(expiresAtMs).toBeGreaterThan(Date.now());
        doorAhead = expiresAtMs - Date.now();
        await s.tick();
        expect(store.rows.get(rowId)!.status).toBe('cancelling');
        // Past it the venue never applies the signed close: the key reads refused for good, the row ends, nothing rests.
        doorAhead = expiresAtMs + 11 * 60 * 1000 - Date.now();
        await s.tick();
        expect(store.rows.get(rowId)!.status).toBe('cancelled');
        expect(await door.orderByKey(person, closeKey)).toMatchObject({ state: 'refused', refusal: { code: 'nonce_rejected' } });
        expect(await closeOf(rowId)).toBeNull();
      },
    );

    it('the CI review on #13982: a cancel recorded while the close is only prepared, the worker holding it gone: the close is never sent', async () => {
      const rowId = await filledEntry();
      const realSubmit = door.submit.bind(door);
      door.submit = (async (...args: Parameters<typeof door.submit>) => {
        if (isClose(args[1])) {
          await s.cancel(person, rowId);
          throw new Error('TEST: the worker holding the prepared close stops before it sends');
        }
        return realSubmit(...args);
      }) as typeof door.submit;
      await s.tick();
      door.submit = realSubmit;
      expect(store.rows.get(rowId)!.status).toBe('placing');
      await s.tick();
      expect(store.rows.get(rowId)!.status).toBe('cancelled');
      // Never sent: the venue holds no order under its key, and the key reads refused, never to be signed later.
      expect((await door.orderByKey(person, spotKeys.leg(store.rows.get(rowId)!, 'close'))).state).toBe('refused');
      await s.tick();
      expect(await closeOf(rowId)).toBeNull();
    });

    it.each(['cancel', 'freeze'] as const)(
      '3: a %s that loses to the close being placed reads the row again and cancels the close resting on the venue',
      async (how) => {
        const rowId = await filledEntry();
        // The first pass moves the row to `placing` and stops before its close is prepared.
        const realSend = s.sendAsAgent.bind(s);
        s.sendAsAgent = (async (row: never, intent: never) => {
          if (isClose((intent as { clientOrderKey?: string }).clientOrderKey)) throw new Error('TEST: the worker stops');
          return realSend(row, intent);
        }) as typeof s.sendAsAgent;
        await s.tick();
        s.sendAsAgent = realSend;
        expect(store.rows.get(rowId)!.status).toBe('placing');
        // The request reads `placing`; before its update, worker B places the close and commits `fired`.
        const other = engine();
        let raced = false;
        if (how === 'cancel') {
          const realMove = store.move.bind(store);
          store.move = (async (...args: Parameters<typeof store.move>) => {
            if (!raced && args[1] === 'placing' && args[2] === 'placing') {
              raced = true;
              await other.tick();
            }
            return realMove(...args);
          }) as typeof store.move;
          const view = await s.cancel(person, rowId);
          store.move = realMove;
          expect(view.id).toBe(rowId);
        } else {
          const realList = store.listForUser.bind(store);
          store.listForUser = (async (...args: Parameters<typeof store.listForUser>) => {
            const rows = await realList(...args);
            if (!raced) {
              raced = true;
              // Worker B's pass ran before the freeze reached it; the freeze holds from here on.
              await other.tick();
              freeze.frozenUsers.add(USER);
            }
            return rows;
          }) as typeof store.listForUser;
          await s.applySelfFreeze(USER);
          store.listForUser = realList;
        }
        expect(raced).toBe(true);
        expect(store.rows.get(rowId)!.status).toBe('fired');
        expect(await closeOf(rowId)).not.toBeNull();
        expect(await closeOf(rowId)).not.toBe('open');
      },
    );
  });
});
