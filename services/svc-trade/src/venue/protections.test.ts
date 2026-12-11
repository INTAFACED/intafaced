import type http from 'node:http';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import { formatAmount, mul, parseAmount, sub } from '@intafaced/ledger-client/money';
import {
  encodeVenueWire,
  venueClientOrderId,
  VenueRefusalError,
  type PreparedVenueAction,
  type UserVenue,
  type UserVenueAccount,
  type UserVenueFill,
} from '@intafaced/venue-contracts';
import { breakevenAnswerSchema, triggerMoveAnswerSchema } from '@intafaced/contracts/trade-venue-door';
import { seedTestVenue, startTestVenueServer, type TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import { HttpUserVenue } from './http-user-venue.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { MemoryFreezeRead } from '../quant/live-run/ports.js';
import { InMemoryEngineProtectionStore } from './protection-store.js';
import { ENGINE_LABEL, positionEnded, ProtectionError, VENUE_LABEL, VenueProtections } from './protections.js';
import { InMemoryEntryExitStore } from './entry-exit-store.js';
import { VenueEntryExits } from './entry-exits.js';
import { InMemoryServerAgentKeyStore, ServerAgentKeys } from './server-agent-keys.js';
import { UserVenueDoor } from './user-venue-door.js';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';

// J-derivatives-03 in svc-trade: a position's protections on the person's own venue account, against the TEST venue
// simulator over HTTP. The venue holds the position; nothing here is posted. Every figure is TEST.

const a = parseAmount;
const ETH = 'ETH-PERP';
const USER = '11111111-1111-4111-8111-11111111d303';
const person = {
  sub: USER,
  userId: USER,
  sid: '33333333-3333-4333-8333-3333333333d3',
  scopes: ['trade:read', 'trade:write'],
  tier: 'basic',
  mfa: false,
  expiresAt: new Date(Date.now() + 600_000),
} as Principal;
const wallet = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade protections')));
const owner = wallet.address.toLowerCase();
const BUILDER = '0x00000000000000000000000000000000000000b3';
/** The owner's close tolerance on this TEST stack: 10% (1000 bps), as the owner decided for stop-loss and reduce-only closes. */
const CLOSE_BPS = 1000;
/** The region of the request that arms a stop: one where trading is open. */
const REGION = 'DE';

async function signed(prepared: PreparedVenueAction) {
  const t = prepared.typedData as TestVenueTypedData;
  const signature = await wallet.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
  return { digest: prepared.digest, signature, signedBy: owner };
}

async function refused(p: Promise<unknown>): Promise<ProtectionError> {
  try {
    await p;
  } catch (err) {
    if (err instanceof ProtectionError) return err;
    throw err;
  }
  throw new Error('expected a ProtectionError');
}

describe('venue protections (J-derivatives-03)', { timeout: 60_000 }, () => {
  let server: http.Server;
  let sim: TestVenueSimulator;
  let url: string;
  beforeAll(async () => {
    ({ server, sim, url } = await startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', chainId: 84532 }));
    await seedTestVenue(sim);
  });
  afterAll(
    () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  );

  let door: UserVenueDoor;
  let store: InMemoryEngineProtectionStore;
  let p: VenueProtections;
  let exits: VenueEntryExits;
  let exitStore: InMemoryEntryExitStore;
  /** How far the engine's clock runs ahead, to pass the time it waits between reads of one entry. */
  let ahead = 0;
  let n = 0;
  const id = (tag: string) => `${tag}-${(n += 1)}`;
  /** What identity answers for the person's level now: a level, or a read that fails. */
  let identity: Principal['tier'] | 'unreadable' = 'basic';
  /** The person's own account freeze, as identity answers it. */
  let freeze = new MemoryFreezeRead();
  const liveTier = async () => {
    if (identity === 'unreadable') throw new Error('TEST: identity is down');
    return identity;
  };

  /** Prepare through the door as the person and sign in their wallet. */
  async function send(prepared: { actionKey: string; prepared: PreparedVenueAction }) {
    return door.submit(person, prepared.actionKey, await signed(prepared.prepared));
  }

  /** The person's venue door, on the venue `connect` reaches. */
  function doorOn(connect: () => Promise<UserVenue>) {
    return new UserVenueDoor({
      connect,
      appEnv: 'test',
      store: new InMemoryPreparedActionStore(),
      stepUp: { check: async () => ({ ok: true }) } as never,
      builder: { address: BUILDER, feeBps: a('1') },
      listings: new StoreVenueRoutingGate(listedTestStore([ETH])),
      slippageCapBps: 50,
      closeSlippageBps: CLOSE_BPS,
      ordersPageMax: 100,
      now: () => new Date(),
    } as never);
  }

  /** Protections and the exits of resting entries on the door now, sharing one key store, as index.ts wires them. */
  function build(keySeed = 'intafaced unit TEST protection seed') {
    const keys = new InMemoryServerAgentKeyStore();
    const now = () => new Date(Date.now() + ahead);
    exitStore = new InMemoryEntryExitStore();
    exits = new VenueEntryExits({
      door,
      store: exitStore,
      keys: new ServerAgentKeys({ store: keys, keySeed, now }),
      closeSlippageBps: CLOSE_BPS,
      liveTier,
      freeze,
      now,
    });
    p = new VenueProtections({ door, store, entryExits: exits, keys, keySeed, closeSlippageBps: CLOSE_BPS, liveTier, freeze, now });
  }

  beforeEach(async () => {
    ahead = 0;
    sim.setMark(ETH, a('3000'));
    sim.setIndex(ETH, a('3000'));
    await seedTestVenue(sim);
    door = doorOn(() => HttpUserVenue.connect({ baseUrl: url, timeoutMs: 5000 }));
    identity = 'basic';
    freeze = new MemoryFreezeRead();
    store = new InMemoryEngineProtectionStore();
    build();
  });

  /** A TEST long of `size` ETH on the person's venue account: funded, 5x, our builder fee approved, bought at market. */
  async function long(size: string) {
    const entryKey = `order:${owner}:${id('open')}`;
    const account = await door.account(owner);
    sim.deposit(account, 'USDC', a('100000'), `chain:protections:${id('d')}`);
    const lev = await door.prepare(person, {
      owner,
      signer: { role: 'owner', address: owner },
      intent: { kind: 'update_leverage', symbol: ETH, leverageBps: 50_000, marginMode: 'isolated' },
      actionKey: `leverage:${owner}:${id('lev')}`,
    });
    await send(lev);
    const fee = await door.prepare(person, {
      owner,
      signer: { role: 'owner', address: owner },
      intent: { kind: 'approve_builder_fee', builder: BUILDER, maxFeeBps: a('5') },
      actionKey: `builder-fee:${owner}:${id('fee')}`,
    });
    await send(fee);
    const opened = await door.prepare(person, {
      owner,
      signer: { role: 'owner', address: owner },
      intent: {
        kind: 'place_order',
        symbol: ETH,
        side: 'buy',
        type: 'market',
        amount: a(size),
        price: a('3100'),
        timeInForce: 'IOC',
        reduceOnly: false,
        clientOrderKey: entryKey,
        builderFee: null,
      },
    });
    expect((await send(opened)).outcome).toMatchObject({ definite: true, accepted: true });
    return entryKey;
  }

  /** A TEST short of `size` ETH on the person's venue account: as `long`, sold at market. */
  async function short(size: string) {
    const account = await door.account(owner);
    sim.deposit(account, 'USDC', a('100000'), `chain:protections:${id('d')}`);
    const lev = await door.prepare(person, {
      owner,
      signer: { role: 'owner', address: owner },
      intent: { kind: 'update_leverage', symbol: ETH, leverageBps: 50_000, marginMode: 'isolated' },
      actionKey: `leverage:${owner}:${id('lev')}`,
    });
    await send(lev);
    const fee = await door.prepare(person, {
      owner,
      signer: { role: 'owner', address: owner },
      intent: { kind: 'approve_builder_fee', builder: BUILDER, maxFeeBps: a('5') },
      actionKey: `builder-fee:${owner}:${id('fee')}`,
    });
    await send(fee);
    const opened = await door.prepare(person, {
      owner,
      signer: { role: 'owner', address: owner },
      intent: {
        kind: 'place_order',
        symbol: ETH,
        side: 'sell',
        type: 'market',
        amount: a(size),
        price: a('2900'),
        timeInForce: 'IOC',
        reduceOnly: false,
        clientOrderKey: `order:${owner}:${id('open')}`,
        builderFee: null,
      },
    });
    expect((await send(opened)).outcome).toMatchObject({ definite: true, accepted: true });
  }

  async function flat() {
    const account = await door.account(owner);
    const pos = (await sim.positions(account)).value.find((x) => x.symbol === ETH);
    if (!pos) return;
    const close = await door.prepare(person, {
      owner,
      signer: { role: 'owner', address: owner },
      intent: {
        kind: 'place_order',
        symbol: ETH,
        side: pos.side === 'long' ? 'sell' : 'buy',
        type: 'market',
        amount: pos.size,
        price: pos.side === 'long' ? a('2000') : a('4000'),
        timeInForce: 'IOC',
        reduceOnly: true,
        clientOrderKey: `order:${owner}:${id('flat')}`,
        builderFee: null,
      },
    });
    await send(close);
  }

  const base = (over: Record<string, unknown>) => ({
    owner,
    symbol: ETH,
    side: 'sell',
    quantity: '1',
    triggerSource: 'mark',
    clientOrderId: id('c'),
    ...over,
  });

  it('a take profit rests on the venue as its trigger order, signed by the wallet, and is listed with the venue order id', async () => {
    await flat();
    await long('1');
    const made = await p.create(person, base({ kind: 'take_profit', triggerPrice: '3100' }), REGION);
    expect(made.restsOn).toBe('venue');
    if (made.restsOn !== 'venue') throw new Error('unreachable');
    expect(made.prepared.intent).toMatchObject({ kind: 'place_order', reduceOnly: true, trigger: { role: 'take_profit', source: 'mark' } });
    expect((await send(made)).outcome).toMatchObject({ accepted: true, order: { status: 'open' } });
    const listed = (await p.list(person, owner)).find((v) => v.actionKey === made.actionKey)!;
    expect(listed).toMatchObject({
      kind: 'take_profit',
      restsOn: 'venue',
      label: VENUE_LABEL,
      status: 'armed',
      quantity: '1',
      triggerPrice: '3100',
    });
    expect(listed.venueOrderId).toMatch(/^sim-/);
  });

  it("on a venue whose trades a session key signs, a stop loss and a take profit are prepared for the person's session key, which signs them with no wallet prompt", async () => {
    await flat();
    await long('1');
    // The person's trading session key, approved on the venue by their wallet (as session-key.ts starts one).
    const session = privateKeyToAccount(keccak256(toHex(`intafaced TEST protections session ${id('k')}`)));
    const agent = session.address.toLowerCase();
    const approve = await door.prepare(person, {
      owner,
      signer: { role: 'owner', address: owner },
      intent: { kind: 'approve_agent', agentAddress: agent, agentName: 'desk', validUntil: null },
      actionKey: `agent-approve:${USER}:${id('a')}`,
    });
    expect((await send(approve)).outcome).toMatchObject({ accepted: true });
    for (const [kind, triggerPrice] of [
      ['stop_loss', '2900'],
      ['take_profit', '3100'],
    ] as const) {
      const made = await p.create(person, base({ kind, triggerPrice, signer: { role: 'agent', address: agent } }), REGION);
      if (made.restsOn !== 'venue') throw new Error(`${kind} rests on the venue`);
      expect(made.prepared.signer).toEqual({ role: 'agent', address: agent });
      const t = made.prepared.typedData as TestVenueTypedData;
      const signature = await session.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
      const sent = await door.submit(person, made.actionKey, { digest: made.prepared.digest, signature, signedBy: agent });
      expect(sent.outcome).toMatchObject({ accepted: true, order: { status: 'open' } });
    }
    // The wallet's own signer stays the default, and a signer that is neither is refused before anything is prepared.
    const plain = await p.create(person, base({ kind: 'stop_loss', triggerPrice: '2800', quantity: '0.5' }), REGION);
    if (plain.restsOn !== 'venue') throw new Error('stop loss rests on the venue');
    expect(plain.prepared.signer).toEqual({ role: 'owner', address: owner });
    expect(
      await refused(
        p.create(person, base({ kind: 'stop_loss', triggerPrice: '2800', signer: { role: 'builder', address: agent } }), REGION),
      ),
    ).toMatchObject({ code: 'trade.protection_request_invalid' });
  });

  it('refuses a take profit on the wrong side of the mark in words, a field a kind does not take, an exit that would enlarge, and more than the position', async () => {
    await flat();
    await long('1');
    const wrong = await refused(p.create(person, base({ kind: 'take_profit', triggerPrice: '2950' }), REGION));
    expect(wrong).toMatchObject({ code: 'trade.protection_wrong_side', status: 400 });
    expect(wrong.message).toBe('That price is on the wrong side of the mark price (now 3000): it must be above it. Nothing was saved.');
    for (const [kind, fields] of [
      ['stop_market', { triggerPrice: '2900', limitPrice: '2890' }],
      ['stop_limit', { triggerPrice: '2900', limitPrice: '2890', trailingDistance: '10' }],
      ['trailing_stop', { trailingDistance: '10', triggerPrice: '2900' }],
      ['take_profit', { triggerPrice: '3100', trailingDistance: '10' }],
    ] as const) {
      expect(await refused(p.create(person, base({ kind, ...fields }), REGION))).toMatchObject({
        code: 'trade.conditional_field_unsupported',
      });
    }
    expect(await refused(p.create(person, base({ kind: 'stop_market', side: 'buy', triggerPrice: '3100' }), REGION))).toMatchObject({
      code: 'trade.conditional_would_increase',
    });
    expect(await refused(p.create(person, base({ kind: 'stop_loss', quantity: '2', triggerPrice: '2900' }), REGION))).toMatchObject({
      code: 'trade.protection_above_position',
    });
    expect(store.rows.size).toBe(0);
  });

  it('a trailing stop needs the agent permission, then runs on our engine; crossed, two workers send it once and it closes the position', async () => {
    await flat();
    await long('1');
    expect(await refused(p.create(person, base({ kind: 'trailing_stop', trailingDistance: '50' }), REGION))).toMatchObject({
      code: 'trade.protection_agent_unapproved',
      status: 409,
    });
    const approval = await p.prepareAgent(person, owner);
    expect((await send(approval)).outcome).toMatchObject({ accepted: true });
    expect(await p.agent(person, owner)).toMatchObject({ approved: true });
    const made = await p.create(person, base({ kind: 'trailing_stop', trailingDistance: '50' }), REGION);
    if (made.restsOn !== 'engine') throw new Error('expected the engine');
    expect(made.protection).toMatchObject({ restsOn: 'engine', label: ENGINE_LABEL, status: 'armed', currentTrigger: '2950' });
    // The mark rises: the trigger trails it.
    sim.setMark(ETH, a('3100'));
    await p.tick();
    expect((await p.list(person, owner)).find((v) => v.id === made.protection.id)).toMatchObject({ currentTrigger: '3050' });
    // The mark falls past it: two workers in the same moment; one claims it, and one order is sent.
    sim.setMark(ETH, a('3040'));
    const other = new VenueProtections({
      door,
      store,
      entryExits: exits,
      keySeed: 'intafaced unit TEST protection seed',
      closeSlippageBps: CLOSE_BPS,
      liveTier,
      freeze,
      now: () => new Date(),
    });
    const [x, y] = await Promise.all([p.tick(), other.tick()]);
    expect(x.fired + y.fired).toBe(1);
    const done = (await p.list(person, owner)).find((v) => v.id === made.protection.id)!;
    expect(done).toMatchObject({ status: 'filled' });
    const account = await door.account(owner);
    const cloid = venueClientOrderId(account.venueId, `protection:fire:${owner}:${made.protection.clientOrderId}`);
    expect((await sim.fills(account, new Date(0))).value.filter((f) => f.venueClientOrderId === cloid)).toHaveLength(1);
    expect((await sim.positions(account)).value.find((x2) => x2.symbol === ETH)).toBeUndefined();
    // A later pass sends nothing more.
    await p.tick();
    expect((await sim.fills(account, new Date(0))).value.filter((f) => f.venueClientOrderId === cloid)).toHaveLength(1);
  });

  it("a stop on the index runs on our engine and fires on the venue's index, not its mark", async () => {
    await flat();
    await long('1');
    await send(await p.prepareAgent(person, owner)).catch(() => undefined);
    const made = await p.create(person, base({ kind: 'stop_market', triggerSource: 'index', triggerPrice: '2900' }), REGION);
    if (made.restsOn !== 'engine') throw new Error('expected the engine');
    sim.setMark(ETH, a('2800'));
    await p.tick();
    expect((await store.get(USER, made.protection.id))!.status).toBe('armed');
    sim.setIndex(ETH, a('2890'));
    await p.tick();
    expect((await store.get(USER, made.protection.id))!.status).toBe('fired');
  });

  it("#13550: a create that meets a read held for the venue's request limit stores nothing, and the same create asked again arms the stop once", async () => {
    await flat();
    await long('1');
    await send(await p.prepareAgent(person, owner)).catch(() => undefined);
    /** How many of the next position reads the venue's request limit holds, as the Hyperliquid adapter refuses them. */
    let holds = 0;
    door = doorOn(async () => {
      const inner = await HttpUserVenue.connect({ baseUrl: url, timeoutMs: 5000 });
      return new Proxy(inner, {
        get(target, prop) {
          const v = Reflect.get(target, prop, target) as unknown;
          if (prop !== 'positions') return typeof v === 'function' ? (v as (...args: unknown[]) => unknown).bind(target) : v;
          return async (account: UserVenueAccount) => {
            if (holds > 0) {
              holds -= 1;
              throw new VenueRefusalError({
                venueId: target.venue.id,
                code: 'venue_down',
                detail: "info clearinghouseState not sent: the venue's rate limit holds reads for 9 s more",
                retryAfterSeconds: 9,
              });
            }
            return (target as UserVenue).positions(account);
          };
        },
      });
    });
    build();
    const account = await door.account(owner);

    // An engine stop: the held read refuses before anything is stored; the same press, asked again, arms one stop.
    const stop = base({ kind: 'stop_market', triggerSource: 'index', triggerPrice: '2900' });
    holds = 1;
    await expect(p.create(person, stop, REGION)).rejects.toMatchObject({ refusal: { code: 'venue_down', retryAfterSeconds: 9 } });
    expect((await store.listForOwner(USER, owner)).filter((r) => r.clientKey === stop.clientOrderId)).toHaveLength(0);
    const armed = await p.create(person, stop, REGION);
    if (armed.restsOn !== 'engine') throw new Error('expected the engine');
    // Asked once more (an answer lost on the way), it is the same stop, not a second one.
    const again = await p.create(person, stop, REGION);
    if (again.restsOn !== 'engine') throw new Error('expected the engine');
    expect(again.protection.id).toBe(armed.protection.id);
    expect((await store.listForOwner(USER, owner)).filter((r) => r.clientKey === stop.clientOrderId)).toHaveLength(1);

    // A stop the venue holds: the held read prepares nothing; asked again, one action, which the wallet signs once.
    const tp = base({ kind: 'take_profit', triggerPrice: '3300' });
    holds = 1;
    await expect(p.create(person, tp, REGION)).rejects.toMatchObject({ refusal: { code: 'venue_down', retryAfterSeconds: 9 } });
    const prepared = await p.create(person, tp, REGION);
    if (prepared.restsOn !== 'venue') throw new Error('expected the venue');
    expect(prepared.reused).toBe(false);
    expect((await send(prepared)).outcome).toMatchObject({ definite: true, accepted: true });
    const repeated = await p.create(person, tp, REGION);
    if (repeated.restsOn !== 'venue') throw new Error('expected the venue');
    expect(repeated.actionKey).toBe(prepared.actionKey);
    expect(repeated.reused).toBe(true);
    const cloid = venueClientOrderId(account.venueId, `protection:${owner}:take_profit:${tp.clientOrderId}`);
    expect((await sim.openOrders(account)).value.filter((o) => o.venueClientOrderId === cloid)).toHaveLength(1);
  });

  it('an engine stop whose position is gone is cancelled, not sent', async () => {
    await flat();
    await long('1');
    await send(await p.prepareAgent(person, owner)).catch(() => undefined);
    const made = await p.create(person, base({ kind: 'trailing_stop', trailingDistance: '20' }), REGION);
    if (made.restsOn !== 'engine') throw new Error('expected the engine');
    await flat();
    sim.setMark(ETH, a('2900'));
    await p.tick();
    expect(await store.get(USER, made.protection.id)).toMatchObject({ status: 'cancelled', cancelReason: 'position_closed' });
  });

  describe('#13399: an engine stop protects the position it was set on, never the next one', () => {
    const position = async () => (await sim.positions(await door.account(owner))).value.find((x) => x.symbol === ETH);
    async function trailing(distance: string) {
      await flat();
      await long('1');
      await send(await p.prepareAgent(person, owner)).catch(() => undefined);
      const made = await p.create(person, base({ kind: 'trailing_stop', trailingDistance: distance }), REGION);
      if (made.restsOn !== 'engine') throw new Error('expected the engine');
      return made.protection;
    }

    it('a long with a trailing stop is closed and a new long opened before the next pass: the price falls past the old trigger and the new long stays open', async () => {
      const old = await trailing('50');
      expect(old).toMatchObject({ status: 'armed', currentTrigger: '2950' });
      await flat();
      await long('1');
      sim.setMark(ETH, a('2900'));
      expect(await p.tick()).toEqual({ fired: 0 });
      expect(await position()).toMatchObject({ side: 'long', size: a('1') });
      expect(await store.get(USER, old.id)).toMatchObject({ status: 'cancelled', cancelReason: 'position_closed' });
      expect((await p.list(person, owner)).find((v) => v.id === old.id)).toMatchObject({ status: 'cancelled' });
      await p.tick();
      expect(await position()).toMatchObject({ side: 'long', size: a('1') });
    });

    it('a pass that sees no position cancels the stop, so a long opened after it is never closed by it', async () => {
      const old = await trailing('3');
      await flat();
      await p.tick();
      expect(await store.get(USER, old.id)).toMatchObject({ status: 'cancelled', cancelReason: 'position_closed' });
      await long('1');
      sim.setMark(ETH, a('2900'));
      await p.tick();
      expect(await position()).toMatchObject({ side: 'long', size: a('1') });
    });

    it('a long reversed to a short cancels its stop at the next pass, with the price nowhere near the trigger', async () => {
      const old = await trailing('50');
      await flat();
      await short('1');
      await p.tick();
      expect(await store.get(USER, old.id)).toMatchObject({ status: 'cancelled', cancelReason: 'position_closed' });
      expect(await position()).toMatchObject({ side: 'short', size: a('1') });
    });

    it("an opening fill the venue stamps after the stop's own clock is the position the stop was set on, never a close", () => {
      const armed = new Date('2026-12-04T15:54:04.000Z');
      const fill = (side: 'buy' | 'sell', amount: string, ms: number) =>
        ({ symbol: ETH, side, amount: a(amount), filledAt: new Date(armed.getTime() + ms) }) as UserVenueFill;
      const row = { symbol: ETH, side: 'sell' as const, createdAt: armed };
      const held = (fills: UserVenueFill[] | null, size = '1') => ({ signed: new Map([[ETH, a(size)]]), fills });
      expect(positionEnded(row, held([fill('buy', '1', 5)]))).toBe(false);
      expect(positionEnded(row, held([fill('buy', '1', 5), fill('buy', '1', 9)], '2'))).toBe(false);
      expect(positionEnded(row, held([fill('sell', '1', 5), fill('buy', '1', 9)]))).toBe(true);
      expect(positionEnded(row, held([fill('sell', '2', 5), fill('buy', '2', 9)]))).toBe(true);
      expect(positionEnded(row, held(null))).toBe(false);
      expect(positionEnded(row, { signed: new Map(), fills: null })).toBe(true);
      expect(positionEnded(row, { signed: new Map([[ETH, -a('1')]]), fills: [] })).toBe(true);
    });

    it("a venue whose fills can't be read never holds back a stop whose price has crossed", async () => {
      const stop = await trailing('50');
      const fills = vi.spyOn(sim, 'fills').mockRejectedValue(new Error('TEST: the fills read is down'));
      try {
        sim.setMark(ETH, a('2940'));
        await p.tick();
        expect(fills).toHaveBeenCalled();
      } finally {
        fills.mockRestore();
      }
      expect((await store.get(USER, stop.id))!.status).toBe('fired');
      expect(await position()).toBeUndefined();
    });

    it('a long added to, never closed, keeps its stop armed, and the stop still fires', async () => {
      const kept = await trailing('50');
      await long('1');
      await p.tick();
      expect(await store.get(USER, kept.id)).toMatchObject({ status: 'armed' });
      sim.setMark(ETH, a('2940'));
      await p.tick();
      expect((await store.get(USER, kept.id))!.status).toBe('fired');
      expect(await position()).toMatchObject({ side: 'long', size: a('1') });
    });
  });

  it("our engine sends an order only on the person's level as identity holds it now, never one of its own", async () => {
    await flat();
    await long('1');
    await send(await p.prepareAgent(person, owner)).catch(() => undefined);
    // Arming checks the level as the door checks a new order: a person below trading arms nothing.
    const below = { ...person, tier: 'none' } as Principal;
    await expect(p.create(below, base({ kind: 'trailing_stop', trailingDistance: '20' }), REGION)).rejects.toMatchObject({
      code: 'tier.insufficient',
    });
    expect(store.rows.size).toBe(0);
    const account = await door.account(owner);
    const fills = async () => (await sim.fills(account, new Date(0))).value.length;
    // Identity can't be read when it crosses: nothing is sent, the stop stays claimed, and it is sent once identity answers.
    const first = await p.create(person, base({ kind: 'stop_market', triggerSource: 'index', triggerPrice: '2900' }), REGION);
    if (first.restsOn !== 'engine') throw new Error('expected the engine');
    const before = await fills();
    identity = 'unreadable';
    sim.setIndex(ETH, a('2890'));
    await p.tick();
    expect((await store.get(USER, first.protection.id))!.status).toBe('firing');
    // Claimed and not sent: it says so in words, not only "triggered".
    expect((await p.list(person, owner)).find((v) => v.id === first.protection.id)).toMatchObject({
      status: 'triggered',
      failure: 'our engine could not send the closing order (TEST: identity is down); it tries again on every pass',
    });
    expect(await fills()).toBe(before);
    // The person's level has dropped below trading since they armed it: the door refuses, nothing is sent, it fails in words.
    identity = 'none';
    await p.tick();
    const failed = (await store.get(USER, first.protection.id))!;
    expect(failed.status).toBe('failed');
    expect(failed.failure).toMatch(/^your verification level no longer allows an order/);
    expect(await fills()).toBe(before);
    expect((await sim.positions(account)).value.find((x) => x.symbol === ETH)).toMatchObject({ size: a('1') });
    // Back at basic, a new stop fires as before.
    identity = 'basic';
    sim.setIndex(ETH, a('3000'));
    const second = await p.create(person, base({ kind: 'stop_market', triggerSource: 'index', triggerPrice: '2900' }), REGION);
    if (second.restsOn !== 'engine') throw new Error('expected the engine');
    sim.setIndex(ETH, a('2890'));
    await p.tick();
    expect((await store.get(USER, second.protection.id))!.status).toBe('fired');
  });

  it("a frozen account, a freeze that can't be read, or a region where trading has closed: our engine sends nothing", async () => {
    await flat();
    await long('1');
    await send(await p.prepareAgent(person, owner)).catch(() => undefined);
    const account = await door.account(owner);
    const fills = async () => (await sim.fills(account, new Date(0))).value.length;
    const before = await fills();
    const stop = await p.create(person, base({ kind: 'stop_market', triggerSource: 'index', triggerPrice: '2900' }), REGION);
    if (stop.restsOn !== 'engine') throw new Error('expected the engine');
    // The freeze can't be read when it crosses: nothing is sent, and the stop stays claimed.
    freeze.down = true;
    sim.setIndex(ETH, a('2890'));
    await p.tick();
    expect((await store.get(USER, stop.protection.id))!.status).toBe('firing');
    expect(await fills()).toBe(before);
    // The person has frozen their own account: nothing is sent, and the stop fails saying so.
    freeze.down = false;
    freeze.frozenUsers.add(USER);
    await p.tick();
    expect(await store.get(USER, stop.protection.id)).toMatchObject({
      status: 'failed',
      failure: 'your account is frozen, so our engine sent no order and nothing was closed',
    });
    expect(await fills()).toBe(before);
    // Failed before any order was prepared, it is still listed with its words, and the list of the account still reads.
    expect((await p.list(person, owner)).find((x) => x.id === stop.protection.id)).toMatchObject({
      status: 'failed',
      failure: 'your account is frozen, so our engine sent no order and nothing was closed',
    });
    // Only "no order under that key" reads as no order: any other failure reading the order still fails the list.
    const spy = vi.spyOn(door, 'orderByKey').mockRejectedValueOnce(new Error('TEST: the order store is down'));
    await expect(p.list(person, owner)).rejects.toThrow('TEST: the order store is down');
    spy.mockRestore();
    // Armed from a region where trading is closed (recorded at arming, KP): checked again before sending, nothing is sent.
    freeze.frozenUsers.clear();
    sim.setIndex(ETH, a('3000'));
    const closed = await p.create(person, base({ kind: 'stop_market', triggerSource: 'index', triggerPrice: '2900' }), 'KP');
    if (closed.restsOn !== 'engine') throw new Error('expected the engine');
    sim.setIndex(ETH, a('2890'));
    await p.tick();
    const failed = (await store.get(USER, closed.protection.id))!;
    expect(failed.status).toBe('failed');
    expect(failed.failure).toMatch(/^trading is no longer allowed for this account/);
    expect((await p.list(person, owner)).find((x) => x.id === closed.protection.id)).toMatchObject({ status: 'failed' });
    expect(await fills()).toBe(before);
    expect((await sim.positions(account)).value.find((x) => x.symbol === ETH)).toMatchObject({ size: a('1') });
  });

  // A stop's market exit and a desk's reduce-only close cross by the owner's close tolerance, 10% on this stack
  // (TRADE_CLOSE_SLIPPAGE_BPS), never a figure of their own.
  it("a long's stop loss rests on the venue at 10% below its trigger, a short's at 10% above", async () => {
    await flat();
    await long('1');
    const sell = await p.create(person, base({ kind: 'stop_loss', triggerPrice: '2900' }), REGION);
    if (sell.restsOn !== 'venue') throw new Error('expected the venue');
    expect(sell.prepared.intent).toMatchObject({ side: 'sell', type: 'market', reduceOnly: true, price: a('2610') });
    await flat();
    await short('1');
    const buy = await p.create(person, base({ kind: 'stop_loss', side: 'buy', triggerPrice: '3100' }), REGION);
    if (buy.restsOn !== 'venue') throw new Error('expected the venue');
    expect(buy.prepared.intent).toMatchObject({ side: 'buy', type: 'market', reduceOnly: true, price: a('3410') });
    await flat();
  });

  it('an engine stop fires its market exit 10% past the mark it crossed at', async () => {
    await flat();
    await long('1');
    await send(await p.prepareAgent(person, owner)).catch(() => undefined);
    const made = await p.create(person, base({ kind: 'stop_market', triggerSource: 'index', triggerPrice: '2900' }), REGION);
    if (made.restsOn !== 'engine') throw new Error('expected the engine');
    const prepared = vi.spyOn(door, 'prepare');
    sim.setMark(ETH, a('2800'));
    sim.setIndex(ETH, a('2890'));
    await p.tick();
    const sent = prepared.mock.calls.map(([, input]) => input.intent).find((i) => i.kind === 'place_order');
    prepared.mockRestore();
    expect(sent).toMatchObject({ side: 'sell', type: 'market', reduceOnly: true, price: a('2520') });
    await flat();
  });

  it('with the close tolerance blank, no stop is armed and no reduce-only close is prepared: refused by name', async () => {
    await flat();
    await long('1');
    const blank = new VenueProtections({
      door,
      store,
      entryExits: exits,
      keySeed: 'intafaced unit TEST protection seed',
      closeSlippageBps: null,
      liveTier,
      freeze,
      now: () => new Date(),
    });
    await expect(blank.create(person, base({ kind: 'stop_loss', triggerPrice: '2900' }), REGION)).rejects.toMatchObject({
      code: 'trade.close_slippage_unset',
    });
    expect(store.rows.size).toBe(0);
    const blankDoor = new UserVenueDoor({
      connect: () => HttpUserVenue.connect({ baseUrl: url, timeoutMs: 5000 }),
      appEnv: 'test',
      store: new InMemoryPreparedActionStore(),
      stepUp: { check: async () => ({ ok: true }) } as never,
      builder: { address: BUILDER, feeBps: a('1') },
      listings: new StoreVenueRoutingGate(listedTestStore([ETH])),
      slippageCapBps: 50,
      closeSlippageBps: null,
      ordersPageMax: 100,
      now: () => new Date(),
    } as never);
    expect(await blankDoor.status()).toMatchObject({ closeSlippageBps: null });
    expect(await door.status()).toMatchObject({ closeSlippageBps: CLOSE_BPS });
    for (const type of ['market', 'limit'] as const) {
      await expect(
        blankDoor.prepare(person, {
          owner,
          signer: { role: 'owner', address: owner },
          intent: {
            kind: 'place_order',
            symbol: ETH,
            side: 'sell',
            type,
            amount: a('1'),
            price: a('2700'),
            timeInForce: 'IOC',
            reduceOnly: true,
            clientOrderKey: `order:${owner}:${id('blank')}`,
            builderFee: null,
          },
        }),
      ).rejects.toMatchObject({ code: 'trade.close_slippage_unset' });
    }
    await flat();
  });

  it('#11070: one press moves the stop to the fee-adjusted breakeven, and the venue then holds exactly one reduce-only stop there', async () => {
    await flat();
    const account = await door.account(owner);
    const fees = (await sim.markets(account)).value.find((m) => m.symbol === ETH)!;
    // TEST rates: the venue charges 4.5 bps to a taker; our builder fee on this TEST door is 1 bp.
    sim.setMarketFees(ETH, { makerFeeBps: { known: true, value: a('1.5') }, takerFeeBps: { known: true, value: a('4.5') } });
    try {
      const openedFrom = new Date(Date.now() - 1);
      await long('2');
      // Refused while the mark is under breakeven: the stop would fire at once.
      await expect(p.breakeven(person, { owner, symbol: ETH, clientOrderId: id('be') })).rejects.toMatchObject({
        code: 'trade.protection_wrong_side',
      });
      sim.setMark(ETH, a('3200'));
      // A stop loss already rests from before.
      const before = await p.create(person, base({ kind: 'stop_loss', quantity: '2', triggerPrice: '2900' }), REGION);
      if (before.restsOn !== 'venue') throw new Error('expected the venue');
      expect((await send(before)).outcome).toMatchObject({ accepted: true });

      // One press: the old stop's cancel first (the venue holds one whole stop at a time), then, called again, the new one.
      const clientOrderId = id('be');
      const first = await p.breakeven(person, { owner, symbol: ETH, clientOrderId });
      expect(first.steps.map((s) => s.does)).toEqual(['cancel_stop']);
      expect(first.replaces).toEqual([before.prepared.venueClientOrderId!.toLowerCase()]);
      expect(first.next).toBe('call_again');
      for (const step of first.steps) expect((await send(step)).outcome).toMatchObject({ definite: true, accepted: true });
      const press = await p.breakeven(person, { owner, symbol: ETH, clientOrderId });
      expect(press.triggerPrice).toBe(first.triggerPrice);
      expect(press.steps.map((s) => s.does)).toEqual(['place_stop']);
      expect(press.next).toBe('done');
      // The answer on the wire is the shared contract's.
      for (const answer of [first, press]) expect(breakevenAnswerSchema.safeParse(encodeVenueWire(answer)).success).toBe(true);
      expect(press.steps[0]!.prepared.intent).toMatchObject({
        kind: 'place_order',
        side: 'sell',
        amount: a('2'),
        reduceOnly: true,
        trigger: { price: a(press.triggerPrice), source: 'mark', role: 'stop_loss' },
      });

      // Worked here from the venue's own records, not from the service: closing the whole position at the trigger nets
      // zero or more after every fee, and one tick lower nets less than zero.
      const position = (await sim.positions(account)).value.find((x) => x.symbol === ETH)!;
      const paid = (await sim.fills(account, openedFrom)).value
        .filter((f) => f.symbol === ETH)
        .reduce((sum, f) => sum + f.venueFee + f.builderFee, 0n);
      expect(press.openingFees).toBe(formatAmount(paid));
      expect(press.closeFeeBps).toBe('5.5');
      const nets = (price: bigint) =>
        mul(sub(price, position.entryPrice), position.size) - paid - mul(mul(price, position.size), a('0.00055'));
      expect(nets(a(press.triggerPrice)) >= 0n).toBe(true);
      expect(nets(a(press.triggerPrice) - fees.tickSize) < 0n).toBe(true);

      for (const step of press.steps) expect((await send(step)).outcome).toMatchObject({ definite: true, accepted: true });
      const resting = (await sim.openOrders(account)).value.filter((o) => o.symbol === ETH && o.trigger);
      expect(resting).toHaveLength(1);
      expect(resting[0]).toMatchObject({
        side: 'sell',
        reduceOnly: true,
        amount: a('2'),
        trigger: { price: a(press.triggerPrice), role: 'stop_loss' },
      });

      // Pressed again: it already rests there alone, so nothing is prepared.
      const again = await p.breakeven(person, { owner, symbol: ETH, clientOrderId: id('be') });
      expect(again.steps).toEqual([]);
      expect(again.triggerPrice).toBe(press.triggerPrice);
    } finally {
      sim.setMarketFees(ETH, { makerFeeBps: fees.makerFeeBps, takerFeeBps: fees.takerFeeBps });
      sim.setMark(ETH, a('3000'));
      await flat();
    }
  });

  it('J-derivatives-32: a dragged take profit and stop move in place on the venue, the same order at the new trigger, one of each', async () => {
    await flat();
    await long('1');
    const account = await door.account(owner);
    const tp = await p.create(person, base({ kind: 'take_profit', triggerPrice: '3100' }), REGION);
    const sl = await p.create(person, base({ kind: 'stop_loss', triggerPrice: '2900' }), REGION);
    if (tp.restsOn !== 'venue' || sl.restsOn !== 'venue') throw new Error('expected the venue');
    for (const made of [tp, sl]) expect((await send(made)).outcome).toMatchObject({ accepted: true });
    const tpId = tp.prepared.venueClientOrderId!;
    try {
      // A moved order is a changed order: a person below trading moves nothing, as the door refuses a changed order.
      const below = { ...person, tier: 'none' } as Principal;
      await expect(p.move(below, { owner, symbol: ETH, venueClientOrderId: tpId, triggerPrice: '3150' })).rejects.toMatchObject({
        code: 'tier.insufficient',
      });
      const moved = await p.move(person, { owner, symbol: ETH, venueClientOrderId: tpId, triggerPrice: '3150' });
      expect(moved).toMatchObject({ role: 'take_profit', from: '3100', triggerPrice: '3150', price: '2835', does: 'move', next: 'done' });
      expect(triggerMoveAnswerSchema.safeParse(encodeVenueWire(moved)).success).toBe(true);
      expect(moved.actionKey).toBe(`trigger-move:${owner}:${tpId.toLowerCase()}:3150`);
      expect(moved.prepared.intent).toEqual({
        kind: 'move_trigger',
        symbol: ETH,
        venueClientOrderId: tpId,
        triggerPrice: a('3150'),
        price: a('2835'),
      });
      // The same drag asked again is the same action, never a second one.
      const again = await p.move(person, { owner, symbol: ETH, venueClientOrderId: tpId, triggerPrice: '3150' });
      expect(again.actionKey).toBe(moved.actionKey);
      expect(again.reused).toBe(true);
      expect((await send(moved)).outcome).toMatchObject({ definite: true, accepted: true });
      const resting = (await sim.openOrders(account)).value.filter((o) => o.symbol === ETH && o.trigger);
      expect(resting.filter((o) => o.trigger!.role === 'take_profit').map((o) => [o.venueClientOrderId, o.trigger!.price])).toEqual([
        [tpId, a('3150')],
      ]);
      expect(resting.filter((o) => o.trigger!.role === 'stop_loss')).toHaveLength(1);

      // A stop dragged above the mark would fire at once: refused in words, nothing prepared.
      const wrong = await refused(
        p.move(person, { owner, symbol: ETH, venueClientOrderId: sl.prepared.venueClientOrderId!, triggerPrice: '3050' }),
      );
      expect(wrong.code).toBe('trade.protection_wrong_side');
      expect(wrong.message).toMatch(/now 3000\): it must be below it\. Nothing was moved\./);
      // An order that is not a waiting stop or take profit of this account.
      expect((await refused(p.move(person, { owner, symbol: ETH, venueClientOrderId: '0xabc', triggerPrice: '2950' }))).code).toBe(
        'trade.trigger_not_resting',
      );
    } finally {
      await flat();
    }
  });

  it('#13878: where the venue moves none in place, a dragged take profit is placed anew beside it, then the old one cancelled; a refused placement leaves the old one', async () => {
    sim.declareMovesTriggersInPlace(false);
    door = doorOn(() => HttpUserVenue.connect({ baseUrl: url, timeoutMs: 5000 }));
    build();
    await flat();
    await long('1');
    const account = await door.account(owner);
    const tp = await p.create(person, base({ kind: 'take_profit', triggerPrice: '3100' }), REGION);
    const sl = await p.create(person, base({ kind: 'stop_loss', triggerPrice: '2900' }), REGION);
    if (tp.restsOn !== 'venue' || sl.restsOn !== 'venue') throw new Error('expected the venue');
    for (const made of [tp, sl]) expect((await send(made)).outcome).toMatchObject({ accepted: true });
    const tpId = tp.prepared.venueClientOrderId!;
    const slId = sl.prepared.venueClientOrderId!;
    const waiting = async (role: 'take_profit' | 'stop_loss') =>
      (await sim.openOrders(account)).value
        .filter((o) => o.symbol === ETH && o.trigger?.role === role && o.trigger.state === 'waiting')
        .map((o) => [o.venueClientOrderId, o.trigger!.price]);
    try {
      // First call: the new take profit, placed beside the old one under the move's own key; nothing cancelled yet.
      const placed = await p.move(person, { owner, symbol: ETH, venueClientOrderId: tpId, triggerPrice: '3150' });
      expect(placed).toMatchObject({ does: 'place', next: 'call_again', role: 'take_profit', from: '3100', triggerPrice: '3150' });
      expect(triggerMoveAnswerSchema.safeParse(encodeVenueWire(placed)).success).toBe(true);
      expect(placed.prepared.intent).toMatchObject({
        kind: 'place_order',
        side: 'sell',
        type: 'market',
        amount: a('1'),
        reduceOnly: true,
        trigger: { price: a('3150'), source: 'mark', role: 'take_profit' },
        clientOrderKey: `trigger-move:${owner}:${tpId.toLowerCase()}:3150`,
      });
      // Asked again before it is sent: the same placement, never a second one.
      expect((await p.move(person, { owner, symbol: ETH, venueClientOrderId: tpId, triggerPrice: '3150' })).actionKey).toBe(
        placed.actionKey,
      );
      expect((await send(placed)).outcome).toMatchObject({ definite: true, accepted: true });
      const newId = placed.prepared.venueClientOrderId!;
      expect(await waiting('take_profit')).toEqual([
        [tpId, a('3100')],
        [newId, a('3150')],
      ]);
      // Second call: the placement was taken, so the old one is cancelled.
      const cancel = await p.move(person, { owner, symbol: ETH, venueClientOrderId: tpId, triggerPrice: '3150' });
      expect(cancel).toMatchObject({ does: 'cancel', next: 'done' });
      expect(cancel.prepared.intent).toMatchObject({ kind: 'cancel_order', symbol: ETH });
      expect((await send(cancel)).outcome).toMatchObject({ definite: true, accepted: true });
      expect(await waiting('take_profit')).toEqual([[newId, a('3150')]]);
      expect(await waiting('stop_loss')).toEqual([[slId, a('2900')]]);

      // The venue refuses the new stop: the old one rests as it was, never cancelled, and the same move asked again is
      // prepared afresh rather than answered with the refusal.
      const refuse = (reason: string | null) =>
        fetch(`${url}/test/account-switches`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(encodeVenueWire({ owner, refuseTriggerMoves: reason })),
        });
      expect((await refuse('TEST: the venue refuses this change')).status).toBe(200);
      const tried = await p.move(person, { owner, symbol: ETH, venueClientOrderId: slId, triggerPrice: '2950' });
      expect(tried).toMatchObject({ does: 'place', next: 'call_again' });
      expect((await send(tried)).outcome).toMatchObject({ definite: true, accepted: false });
      expect(await waiting('stop_loss')).toEqual([[slId, a('2900')]]);
      expect((await refuse(null)).status).toBe(200);
      const again = await p.move(person, { owner, symbol: ETH, venueClientOrderId: slId, triggerPrice: '2950' });
      expect(again).toMatchObject({ does: 'place', next: 'call_again' });
      expect(again.actionKey).not.toBe(tried.actionKey);
      expect(again.prepared.venueClientOrderId).toBe(tried.prepared.venueClientOrderId);
    } finally {
      sim.declareMovesTriggersInPlace(true);
      await flat();
    }
  });

  // A stop dragged 2900 -> 2850 -> back to 2900 is a new move each time: never the first drag's stored, answered action
  // replayed while the venue holds 2850, so "Stop moved" is said only of a stop the venue moved.
  it('J-derivatives-32: a stop dragged back to a trigger it was moved to before is moved there on the venue', async () => {
    await flat();
    await long('1');
    const account = await door.account(owner);
    const sl = await p.create(person, base({ kind: 'stop_loss', triggerPrice: '2800' }), REGION);
    if (sl.restsOn !== 'venue') throw new Error('expected the venue');
    expect((await send(sl)).outcome).toMatchObject({ accepted: true });
    const slId = sl.prepared.venueClientOrderId!;
    const restsAt = async () =>
      (await sim.openOrders(account)).value.find((o) => o.venueClientOrderId?.toLowerCase() === slId.toLowerCase())!.trigger!.price;
    try {
      const first = await p.move(person, { owner, symbol: ETH, venueClientOrderId: slId, triggerPrice: '2900' });
      expect((await send(first)).outcome).toMatchObject({ definite: true, accepted: true });
      expect(await restsAt()).toBe(a('2900'));
      const second = await p.move(person, { owner, symbol: ETH, venueClientOrderId: slId, triggerPrice: '2850' });
      expect((await send(second)).outcome).toMatchObject({ definite: true, accepted: true });
      expect(await restsAt()).toBe(a('2850'));
      // Dragged back to 2900: a new move, as the person sees it.
      const back = await p.move(person, { owner, symbol: ETH, venueClientOrderId: slId, triggerPrice: '2900' });
      const sent = await send(back);
      // What the person is told (accepted) must be what the venue holds.
      expect(sent.outcome).toMatchObject({ definite: true, accepted: true });
      expect(await restsAt()).toBe(a('2900'));
    } finally {
      await flat();
    }
  });
  it('#11070: refused in words with no position, or with a fee the venue does not report', async () => {
    await flat();
    expect((await refused(p.breakeven(person, { owner, symbol: ETH, clientOrderId: id('be') }))).code).toBe('trade.breakeven_no_position');
    const account = await door.account(owner);
    const fees = (await sim.markets(account)).value.find((m) => m.symbol === ETH)!;
    sim.setMarketFees(ETH, { makerFeeBps: { known: false }, takerFeeBps: { known: false } });
    try {
      await long('1');
      expect((await refused(p.breakeven(person, { owner, symbol: ETH, clientOrderId: id('be') }))).code).toBe(
        'trade.breakeven_fees_unknown',
      );
    } finally {
      sim.setMarketFees(ETH, { makerFeeBps: fees.makerFeeBps, takerFeeBps: fees.takerFeeBps });
      await flat();
    }
  });

  it('#11089: an approval the venue refused (agent_removal_pending) is prepared and sent again under a new key; an accepted one never twice', async () => {
    // The venue still holds an ended agent's removal for the next `pending` approvals it is sent, as Hyperliquid does.
    let pending = 6;
    const sends: string[] = [];
    const held = new UserVenueDoor({
      connect: async () => {
        const inner = await HttpUserVenue.connect({ baseUrl: url, timeoutMs: 5000 });
        return new Proxy(inner, {
          get(target, prop, receiver) {
            const v = Reflect.get(target, prop, receiver) as unknown;
            if (prop !== 'submit') return typeof v === 'function' ? (v as (...args: unknown[]) => unknown).bind(target) : v;
            return async (prepared: PreparedVenueAction, signature: Parameters<HttpUserVenue['submit']>[1]) => {
              if (prepared.intent.kind === 'approve_agent') sends.push(prepared.digest);
              if (prepared.intent.kind === 'approve_agent' && pending > 0) {
                pending -= 1;
                return {
                  definite: true as const,
                  accepted: false as const,
                  refusal: { venueId: inner.venue.id, code: 'agent_removal_pending' as const, detail: 'User has pending agent removal' },
                  asOf: new Date(),
                };
              }
              return target.submit(prepared, signature);
            };
          },
        });
      },
      appEnv: 'test',
      store: new InMemoryPreparedActionStore(),
      stepUp: { check: async () => ({ ok: true }) } as never,
      builder: { address: BUILDER, feeBps: a('1') },
      listings: new StoreVenueRoutingGate(listedTestStore([ETH])),
      slippageCapBps: 50,
      closeSlippageBps: CLOSE_BPS,
      ordersPageMax: 100,
      now: () => new Date(),
      wait: async () => undefined,
    } as never);
    const q = new VenueProtections({
      door: held,
      store: new InMemoryEngineProtectionStore(),
      entryExits: exits,
      keySeed: 'intafaced unit TEST protection seed #11089',
      closeSlippageBps: CLOSE_BPS,
      liveTier,
      freeze,
      now: () => new Date(),
    });
    const sendHeld = async (x: { actionKey: string; prepared: PreparedVenueAction }) =>
      held.submit(person, x.actionKey, await signed(x.prepared));
    // The first approval and its four resends are all refused: the refusal stands, nothing is approved.
    const first = await q.prepareAgent(person, owner);
    expect((await sendHeld(first)).outcome).toMatchObject({ definite: true, accepted: false, refusal: { code: 'agent_removal_pending' } });
    expect(sends).toHaveLength(5);
    expect(await q.agent(person, owner)).toMatchObject({ approved: false });
    // Only the same approval's next try is waived: the refused key under any other business key is still refused.
    await expect(
      held.prepare(person, {
        owner,
        signer: { role: 'owner', address: owner },
        intent: {
          kind: 'approve_agent',
          agentAddress: q.protectionKey(USER, owner).address.toLowerCase(),
          agentName: 'other',
          validUntil: null,
        },
        actionKey: `other-agent:${owner}:11089`,
      }),
    ).rejects.toMatchObject({ code: 'trade.venue_session_key_reused' });
    // Approve again: a new key and new bytes, sent to the venue again, never the stored refusal replayed.
    const second = await q.prepareAgent(person, owner);
    expect(second.actionKey).not.toBe(first.actionKey);
    expect(second.reused).toBe(false);
    expect(second.prepared.digest).not.toBe(first.prepared.digest);
    const answered = await sendHeld(second);
    expect(answered).toMatchObject({ replayed: false, outcome: { definite: true, accepted: true } });
    expect(sends).toHaveLength(7);
    expect(sends[6]).toBe(second.prepared.digest);
    expect(await q.agent(person, owner)).toMatchObject({ approved: true });
    // Accepted: Approve again is that same stored approval, and sending it again sends nothing to the venue.
    const third = await q.prepareAgent(person, owner);
    expect(third).toMatchObject({ actionKey: second.actionKey, reused: true, signed: true });
    expect(await sendHeld(third)).toMatchObject({ replayed: true, outcome: { accepted: true } });
    expect(sends).toHaveLength(7);
    // The first, refused key still answers its own refusal: it is never sent again either.
    expect(await sendHeld(first)).toMatchObject({ replayed: true, outcome: { accepted: false } });
    expect(sends).toHaveLength(7);
  });

  describe('#12956: a fired stop whose first send got no answer', () => {
    /** What the venue does with each of our engine's closing orders in turn: never gets it, or takes it and the answer is lost. */
    let plan: ('lose' | 'land_then_lose')[] = [];
    /** Every closing order our engine sent to the venue, in order. */
    let sent: PreparedVenueAction[] = [];
    const isClose = (prepared: PreparedVenueAction) =>
      prepared.intent.kind === 'place_order' && prepared.intent.clientOrderKey.startsWith('protection:fire:');

    /**
     * The TEST venue, where a closing order may be lost on the way, and an IOC sell whose worst price is above the mark
     * fills nothing and is refused, as Hyperliquid refuses it ("could not immediately match"): the seeded book does not
     * follow the mark, so the venue's own answer to a book that ran past the price is played here.
     */
    async function lossy(): Promise<UserVenue> {
      const inner = await HttpUserVenue.connect({ baseUrl: url, timeoutMs: 5000 });
      return new Proxy(inner, {
        get(target, prop) {
          const v = Reflect.get(target, prop, target) as unknown;
          if (prop !== 'submit') return typeof v === 'function' ? (v as (...args: unknown[]) => unknown).bind(target) : v;
          return async (prepared: PreparedVenueAction, signature: Parameters<HttpUserVenue['submit']>[1]) => {
            if (!isClose(prepared) || prepared.intent.kind !== 'place_order') return target.submit(prepared, signature);
            sent.push(prepared);
            const step = plan.shift();
            if (step === 'lose') return { definite: false as const, reason: 'timeout' as const };
            if (step === 'land_then_lose') {
              await target.submit(prepared, signature);
              return { definite: false as const, reason: 'connection_lost' as const };
            }
            const market = (await target.markets(prepared.account)).value.find((m) => m.symbol === ETH)!;
            if (market.mark.known && prepared.intent.side === 'sell' && prepared.intent.price > market.mark.value)
              return {
                definite: true as const,
                accepted: false as const,
                refusal: {
                  venueId: target.venue.id,
                  code: 'venue_rejected' as const,
                  detail: 'Order could not immediately match against any resting orders.',
                },
                asOf: new Date(),
              };
            return target.submit(prepared, signature);
          };
        },
      });
    }

    beforeEach(() => {
      plan = [];
      sent = [];
      door = doorOn(lossy);
      // A key of its own: an earlier test replaced the shared seed's key on this venue account.
      build('intafaced unit TEST protection seed #12956');
    });

    /** A 1 ETH long with a stop on the index at 2900, crossed now on a mark of 2800: its close is stored at 2520. */
    async function crossedStop() {
      await flat();
      await long('1');
      await send(await p.prepareAgent(person, owner)).catch(() => undefined);
      const made = await p.create(person, base({ kind: 'stop_market', triggerSource: 'index', triggerPrice: '2900' }), REGION);
      if (made.restsOn !== 'engine') throw new Error('expected the engine');
      sim.setMark(ETH, a('2800'));
      sim.setIndex(ETH, a('2890'));
      await p.tick();
      return made.protection;
    }

    const ourFills = async () => {
      const account = await door.account(owner);
      const ours = new Set(sent.map((x) => x.venueClientOrderId));
      return (await sim.fills(account, new Date(0))).value.filter((f) => ours.has(f.venueClientOrderId));
    };
    const position = async () => (await sim.positions(await door.account(owner))).value.find((x) => x.symbol === ETH);

    it('a first send that never landed is sent again as it was stored once the mark moves, and the position closes once', async () => {
      plan = ['lose'];
      const stop = await crossedStop();
      expect(sent).toHaveLength(1);
      expect(sent[0]!.intent).toMatchObject({ side: 'sell', reduceOnly: true, price: a('2520') });
      expect((await store.get(USER, stop.id))!.status).toBe('firing');
      expect(await position()).toMatchObject({ size: a('1') });
      // Not sent yet, and the trader is told so in words, not only "triggered".
      expect((await p.list(person, owner)).find((v) => v.id === stop.id)).toMatchObject({
        status: 'triggered',
        failure: expect.stringMatching(/^the venue has not answered the closing order our engine sent/),
      });
      sim.setMark(ETH, a('2700'));
      await p.tick();
      expect(sent).toHaveLength(2);
      expect(sent[1]!.digest).toBe(sent[0]!.digest);
      expect(await store.get(USER, stop.id)).toMatchObject({ status: 'fired', failure: null });
      expect(await position()).toBeUndefined();
      expect(await ourFills()).toHaveLength(1);
      await p.tick();
      expect(sent).toHaveLength(2);
      expect(await ourFills()).toHaveLength(1);
      expect((await p.list(person, owner)).find((v) => v.id === stop.id)).toMatchObject({ status: 'filled', failure: null });
    });

    it('a mark past the stored worst price: the stored order is refused, then one fresh order from the new mark closes the position', async () => {
      plan = ['lose'];
      const stop = await crossedStop();
      expect((await store.get(USER, stop.id))!.status).toBe('firing');
      sim.setMark(ETH, a('2400'));
      sim.setIndex(ETH, a('2390'));
      await p.tick();
      expect(sent).toHaveLength(3);
      expect(sent[1]!.digest).toBe(sent[0]!.digest);
      expect(sent[2]!.intent).toMatchObject({ side: 'sell', reduceOnly: true, price: a('2160') });
      expect(sent[2]!.venueClientOrderId).not.toBe(sent[0]!.venueClientOrderId);
      expect(await store.get(USER, stop.id)).toMatchObject({ status: 'fired', failure: null });
      expect(await position()).toBeUndefined();
      expect(await ourFills()).toHaveLength(1);
      expect((await p.list(person, owner)).find((v) => v.id === stop.id)).toMatchObject({
        status: 'filled',
        venueClientOrderId: sent[2]!.venueClientOrderId,
      });
      await p.tick();
      expect(sent).toHaveLength(3);
    });

    it('a stored order refused while the mark is still within its worst price is not sent again: the stop fails in the venue’s words', async () => {
      plan = ['lose'];
      const stop = await crossedStop();
      // The mark climbs back above the stored worst price, but the venue now refuses the order outright.
      const refuse = vi.spyOn(HttpUserVenue.prototype, 'submit').mockResolvedValueOnce({
        definite: true,
        accepted: false,
        refusal: { venueId: 'test', code: 'venue_rejected', detail: 'TEST: the venue refused the close' },
        asOf: new Date(),
      });
      sim.setMark(ETH, a('2750'));
      await p.tick();
      refuse.mockRestore();
      expect(sent).toHaveLength(2);
      expect(await store.get(USER, stop.id)).toMatchObject({ status: 'failed', failure: 'TEST: the venue refused the close' });
      expect(await position()).toMatchObject({ size: a('1') });
      await p.tick();
      expect(sent).toHaveLength(2);
    });

    it('a first order that did land after all is read back, never sent again, and the stop is fired', async () => {
      plan = ['land_then_lose'];
      const stop = await crossedStop();
      expect(sent).toHaveLength(1);
      expect(await position()).toBeUndefined();
      expect((await store.get(USER, stop.id))!.status).toBe('firing');
      sim.setMark(ETH, a('2600'));
      await p.tick();
      expect(sent).toHaveLength(1);
      expect(await store.get(USER, stop.id)).toMatchObject({ status: 'fired' });
      expect(await ourFills()).toHaveLength(1);
    });
  });

  /**
   * A venue that links no exit to an entry order, as Hyperliquid's adapter today (packages/venue-hyperliquid venue.ts
   * `orderWire`: an intent with `parentClientOrderKey` is refused `not_offered`, its markets offer no `attachedExits`).
   */
  async function likeHyperliquid(): Promise<UserVenue> {
    const venue = await HttpUserVenue.connect({ baseUrl: url, timeoutMs: 5000 });
    return new Proxy(venue, {
      get(target, key) {
        if (key === 'markets')
          return async (account: Parameters<UserVenue['markets']>[0]) => {
            const read = await target.markets(account);
            return { ...read, value: read.value.map((m) => ({ ...m, attachedExits: false })) };
          };
        if (key === 'prepare')
          return async (...args: Parameters<UserVenue['prepare']>) => {
            const intent = args[2];
            if (intent.kind === 'place_order' && intent.parentClientOrderKey)
              throw new VenueRefusalError({
                venueId: target.venue.id,
                code: 'not_offered',
                detail: 'an order attached to an entry is not offered on this venue yet',
              });
            return target.prepare(...args);
          };
        const value = Reflect.get(target, key, target) as unknown;
        return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
      },
    });
  }

  function onVenueLikeHyperliquid(keySeed?: string) {
    door = doorOn(likeHyperliquid);
    build(keySeed);
  }

  it("J-derivatives-03 #4 on a venue that links no exit to an entry (#11255): the ticket's take profit and stop loss, attached once the entry filled, rest as reduce-only triggers on the filled size", async () => {
    onVenueLikeHyperliquid();
    await flat();
    const entry = await long('0.5');
    for (const [kind, triggerPrice] of [
      ['take_profit', '3200'],
      ['stop_loss', '2850'],
    ] as const) {
      const made = await p.create(person, base({ kind, triggerPrice, quantity: '0.5', attachTo: entry }), REGION);
      if (made.restsOn !== 'venue') throw new Error(`${kind} rests on the venue`);
      expect(made.prepared.intent).toMatchObject({ kind: 'place_order', reduceOnly: true, side: 'sell', trigger: { role: kind } });
      expect((made.prepared.intent as { parentClientOrderKey?: string | null }).parentClientOrderKey ?? null).toBeNull();
      expect((await send(made)).outcome).toMatchObject({ accepted: true, order: { status: 'open' } });
    }
    const armed = (await p.list(person, owner)).filter((v) => v.restsOn === 'venue' && v.status === 'armed');
    expect(armed.map((v) => [v.kind, v.triggerPrice, v.quantity]).sort()).toEqual([
      ['stop_loss', '2850', '0.5'],
      ['take_profit', '3200', '0.5'],
    ]);
  });

  it('J-derivatives-03 #4 on a venue that links no exit to an entry: an exit attached to an entry the venue does not have, or larger than what a finished entry filled, is refused, nothing prepared', async () => {
    onVenueLikeHyperliquid();
    await flat();
    await long('0.5');
    const filled = await long('0.2');
    const over = await refused(
      p.create(person, base({ kind: 'stop_loss', triggerPrice: '2850', quantity: '0.3', attachTo: filled }), REGION),
    );
    expect(over.code).toBe('trade.protection_above_entry_fill');
    const unknown = await refused(
      p.create(person, base({ kind: 'take_profit', triggerPrice: '3200', quantity: '0.5', attachTo: `order:${owner}:never-sent` }), REGION),
    );
    expect(unknown.code).toBe('trade.attached_entry_unfilled');
  });

  // The wait for the fill is the engine's, so no page, market or tab has to stay open for the stop to be set.
  describe('an entry that still rests, on a venue that links no exits to it', () => {
    const other = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade protections seller'))).address.toLowerCase();

    /** A resting limit long of 0.8 at 3000, inside the book, with the stop and target the ticket saves with it. */
    async function restWithExits(exitsAt = { stop_loss: '2850', take_profit: '3200' }) {
      const entry = `order:${owner}:${id('rest')}`;
      resting = entry;
      const placed = await door.prepare(person, {
        owner,
        signer: { role: 'owner', address: owner },
        intent: {
          kind: 'place_order',
          symbol: ETH,
          side: 'buy',
          type: 'limit',
          amount: a('0.8'),
          price: a('3000'),
          timeInForce: 'GTC',
          reduceOnly: false,
          clientOrderKey: entry,
          builderFee: null,
        },
      });
      expect((await send(placed)).outcome).toMatchObject({ accepted: true, order: { status: 'open' } });
      for (const kind of ['stop_loss', 'take_profit'] as const)
        expect(await p.create(person, base({ kind, triggerPrice: exitsAt[kind], quantity: '0.8', attachTo: entry }), REGION)).toMatchObject(
          { restsOn: 'entry' },
        );
      return entry;
    }

    /** Another TEST wallet sells `size` into the resting entry. */
    async function fill(size: string) {
      const account = { ...(await door.account(owner)), owner: other };
      const signer = { role: 'owner' as const, address: other };
      const sold = sim.testApplyUnsigned(account, signer, {
        kind: 'place_order',
        symbol: ETH,
        side: 'sell',
        type: 'limit',
        amount: a(size),
        price: a('3000'),
        timeInForce: 'IOC',
        reduceOnly: false,
        clientOrderKey: `order:${other}:${id('sell')}`,
        builderFee: null,
      });
      expect(sold).toMatchObject({ accepted: true, order: { status: 'filled' } });
    }

    async function pass() {
      ahead += 60_000;
      await exits.tick();
    }
    const armed = async () =>
      (await p.list(person, owner))
        .filter((v) => v.status === 'armed')
        .map((v) => [v.kind, v.triggerPrice, v.quantity])
        .sort();
    const approve = async () => send(await p.prepareAgent(person, owner));

    let resting = '';
    beforeEach(async () => {
      // A key of its own: the venue never approves one again that an earlier test replaced.
      onVenueLikeHyperliquid(id('intafaced unit TEST entry exits seed'));
      await flat();
      const account = { ...(await door.account(owner)), owner: other };
      sim.deposit(account, 'USDC', a('100000'), `chain:protections:${id('d')}`);
      sim.testApplyUnsigned(
        account,
        { role: 'owner', address: other },
        { kind: 'update_leverage', symbol: ETH, leverageBps: 50_000, marginMode: 'isolated' },
      );
      // Leaves the account funded, at 5x, with our builder fee approved.
      await long('0.1');
      await flat();
    });
    afterEach(async () => {
      sim.testApplyUnsigned(
        await door.account(owner),
        { role: 'owner', address: owner },
        { kind: 'cancel_order', symbol: ETH, clientOrderKey: resting },
      );
      await flat();
    });

    it('sets both on the 0.5 that fills with no page open, then on the 0.3 that fills after, and never twice', async () => {
      await restWithExits();
      await approve();
      await pass();
      expect(await armed()).toEqual([]);

      await fill('0.5');
      await pass();
      const first = [
        ['stop_loss', '2850', '0.5'],
        ['take_profit', '3200', '0.5'],
      ];
      expect(await armed()).toEqual(first);
      await pass();
      expect(await armed()).toEqual(first);

      await fill('0.3');
      await pass();
      await pass();
      expect(await armed()).toEqual([
        ['stop_loss', '2850', '0.3'],
        ['stop_loss', '2850', '0.5'],
        ['take_profit', '3200', '0.3'],
        ['take_profit', '3200', '0.5'],
      ]);
      expect([...exitStore.rows.values()].map((r) => r.status)).toEqual(['set', 'set']);
      expect((await exits.list(person, owner)).exits).toEqual([]);
    });

    it("#13400: judges the exits on the entry's limit price, not the mark it has yet to reach, and sets them once it fills", async () => {
      sim.setMark(ETH, a('3100'));
      const entry = await restWithExits({ stop_loss: '2950', take_profit: '3050' });
      const above = await refused(
        p.create(person, base({ kind: 'stop_loss', triggerPrice: '3060', quantity: '0.8', attachTo: entry }), REGION),
      );
      expect(above.code).toBe('trade.protection_wrong_side');
      expect(above.message).toContain("the entry's limit price (3000): it must be below it");
      await approve();
      sim.setMark(ETH, a('3000'));
      await fill('0.8');
      await pass();
      expect(await armed()).toEqual([
        ['stop_loss', '2950', '0.8'],
        ['take_profit', '3050', '0.8'],
      ]);
    });

    it('#13400: on a venue that links exits to their entry, the same exits are taken and rest with it', async () => {
      sim.setMark(ETH, a('3100'));
      const entry = await restWithExits({ stop_loss: '2950', take_profit: '3050' });
      door = doorOn(() => HttpUserVenue.connect({ baseUrl: url, timeoutMs: 5000 }));
      build();
      for (const [kind, triggerPrice] of [
        ['stop_loss', '2950'],
        ['take_profit', '3050'],
      ] as const) {
        const made = await p.create(person, base({ kind, triggerPrice, quantity: '0.8', attachTo: entry }), REGION);
        if (made.restsOn !== 'venue') throw new Error(`${kind} rests on the venue`);
        expect((await send(made)).outcome).toMatchObject({ accepted: true, order: { status: 'open' } });
      }
      sim.setMark(ETH, a('3000'));
      await fill('0.8');
      expect(await armed()).toEqual([
        ['stop_loss', '2950', '0.8'],
        ['take_profit', '3050', '0.8'],
      ]);
    });

    it('says what filled with no stop until the person approves the key, then sets it', async () => {
      await restWithExits();
      await fill('0.5');
      await pass();
      expect(await armed()).toEqual([]);
      expect((await exits.list(person, owner)).exits).toMatchObject([
        { kind: 'stop_loss', status: 'waiting', unprotected: '0.5' },
        { kind: 'take_profit', status: 'waiting', unprotected: '0.5' },
      ]);
      await approve();
      await pass();
      expect((await armed()).map(([, , size]) => size)).toEqual(['0.5', '0.5']);
      expect((await exits.list(person, owner)).exits.map((e) => e.unprotected)).toEqual(['0', '0']);
    });

    it('a worker that stops after sending a part, before it recorded anything, does not send that part again', async () => {
      await restWithExits();
      await approve();
      await fill('0.5');
      const crash = vi.spyOn(exitStore, 'setUnprotected').mockImplementation(async (_id, amount) => {
        if (amount === 0n) throw new Error('TEST: the worker stopped here');
      });
      await pass();
      await pass();
      crash.mockRestore();
      await pass();
      expect((await armed()).map(([kind, , size]) => [kind, size])).toEqual([
        ['stop_loss', '0.5'],
        ['take_profit', '0.5'],
      ]);
    });

    it('a price already past the stop when the entry fills is said in words, and no order is sent', async () => {
      await restWithExits();
      await approve();
      await fill('0.5');
      sim.setMark(ETH, a('2840'));
      await pass();
      expect((await exits.list(person, owner)).exits.find((e) => e.kind === 'stop_loss')).toMatchObject({
        status: 'failed',
        unprotected: '0.5',
        failure: 'the mark price (2840) had already passed 2850 when the order filled',
      });
    });

    it('an entry cancelled after a part filled keeps the exits on that part and gets no more', async () => {
      const entry = await restWithExits();
      await approve();
      await fill('0.5');
      await pass();
      sim.testApplyUnsigned(
        await door.account(owner),
        { role: 'owner', address: owner },
        { kind: 'cancel_order', symbol: ETH, clientOrderKey: entry },
      );
      await pass();
      await pass();
      expect((await armed()).map(([kind, , size]) => [kind, size])).toEqual([
        ['stop_loss', '0.5'],
        ['take_profit', '0.5'],
      ]);
      expect([...exitStore.rows.values()].map((r) => r.status)).toEqual(['set', 'set']);
    });

    it("a first fill below the venue's smallest order waits for the next one, then one order covers both", async () => {
      await restWithExits();
      await approve();
      await fill('0.01');
      sim.setMarketLimits(ETH, { minOrderNotional: a('100') });
      try {
        await pass();
        expect(await armed()).toEqual([]);
        expect((await exits.list(person, owner)).exits.map((e) => [e.status, e.unprotected])).toEqual([
          ['waiting', '0.01'],
          ['waiting', '0.01'],
        ]);
        await fill('0.5');
        await pass();
        expect((await armed()).map(([, , size]) => size)).toEqual(['0.51', '0.51']);
      } finally {
        sim.setMarketLimits(ETH, { minOrderNotional: null });
      }
    });

    it('a later part the venue refuses keeps the first part covered and says what has no stop, in its words', async () => {
      await restWithExits();
      await approve();
      await fill('0.5');
      await pass();
      await fill('0.2');
      sim.setMarketLimits(ETH, { minOrderNotional: a('100000') });
      try {
        sim.testApplyUnsigned(
          await door.account(owner),
          { role: 'owner', address: owner },
          { kind: 'cancel_order', symbol: ETH, clientOrderKey: resting },
        );
        await pass();
      } finally {
        sim.setMarketLimits(ETH, { minOrderNotional: null });
      }
      expect((await armed()).map(([, , size]) => size)).toEqual(['0.5', '0.5']);
      const shown = (await exits.list(person, owner)).exits;
      expect(shown.map((e) => [e.status, e.unprotected])).toEqual([
        ['failed', '0.2'],
        ['failed', '0.2'],
      ]);
      expect(shown[0]?.failure).toContain('smallest order');
    });

    it('a frozen account gets no order from our engine', async () => {
      await restWithExits();
      await approve();
      await fill('0.5');
      freeze.frozenUsers.add(USER);
      await pass();
      expect(await armed()).toEqual([]);
      expect((await exits.list(person, owner)).exits.map((e) => e.status)).toEqual(['failed', 'failed']);
    });
  });
});
