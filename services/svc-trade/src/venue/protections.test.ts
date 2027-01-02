import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import type http from 'node:http';
import Fastify from 'fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import { formatAmount, mul, parseAmount, sub } from '@intafaced/ledger-client/money';
import {
  encodeVenueWire,
  venueClientOrderId,
  VenueRefusalError,
  type PlaceUserOrderIntent,
  type PreparedVenueAction,
  type UserVenue,
  type UserVenueAccount,
  type UserVenueFill,
  type UserVenueOrder,
} from '@intafaced/venue-contracts';
import { breakevenAnswerSchema, triggerMoveAnswerSchema } from '@intafaced/contracts/trade-venue-door';
import { startTestVenueServer, testVenueHandler, type TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import { PracticeStore, PracticeVenue, type ListedCoin } from '@intafaced/venue-practice';
import { HttpUserVenue } from './http-user-venue.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { MemoryFreezeRead } from '../quant/live-run/ports.js';
import { InMemoryEngineProtectionStore } from './protection-store.js';
import { attachProtectionRoutes } from './protections-rest.js';
import { ENGINE_LABEL, positionEnded, ProtectionError, VenueProtections } from './protections.js';
import { InMemoryEntryExitStore } from './entry-exit-store.js';
import { VenueEntryExits } from './entry-exits.js';
import { recoverInThread, type RecoverSigner } from './signer-recovery.js';
import { InMemoryServerAgentKeyStore, ServerAgentKeys } from './server-agent-keys.js';
import { UserVenueDoor, UserVenueDoorError } from './user-venue-door.js';
import { listedTestStore, MemoryVenueListingStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
import { requestLane } from './venue-lane.js';
import { seedTestVenueUnsigned } from './test-venue-door.testkit.js';
import { watchedVenue } from './watched-venue.test-harness.js';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
let testNowMs = TEST_NOW_MS;
const tickClock = (ms = 1_000) => {
  testNowMs += ms;
  vi.setSystemTime(testNowMs);
};
beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(testNowMs);
});
beforeEach(() => {
  tickClock(60_000);
});
afterAll(() => {
  vi.useRealTimers();
});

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
  expiresAt: new Date(TEST_NOW_MS + 24 * 3_600_000),
} as Principal;
const wallet = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade protections')));
const owner = wallet.address.toLowerCase();
const BUILDER = '0x00000000000000000000000000000000000000b3';
const CLOSE_BPS = 1000;
const REGION = 'DE';
/** The practice exchange keeps real files and waits for the disk at every commit. In memory, where the machine has that, the wait is nothing. */
const PRACTICE_FILES = existsSync('/dev/shm') ? '/dev/shm' : tmpdir();

async function signed(prepared: PreparedVenueAction) {
  const t = prepared.typedData as TestVenueTypedData;
  const signature = await wallet.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
  SIGNED_HERE.set(`${prepared.digest} ${signature}`, owner);
  return { digest: prepared.digest, signature, signedBy: owner };
}

/** What the wallet above signed is known to be its own. Every other signature, and every changed one, is recovered as in the service. */
const SIGNED_HERE = new Map<string, string>();
const recoverSigner: RecoverSigner = async (hash, signature) =>
  SIGNED_HERE.get(`${hash} ${signature}`) ?? (await recoverInThread(hash, signature));

/** The venue's own HTTP handler asked without a socket: the same paths, headers, texts and refusals, for 1,700 calls. */
function askDirectly(handler: http.RequestListener): typeof fetch {
  return (input, init) =>
    new Promise((resolve, reject) => {
      const signal = init?.signal;
      if (signal?.aborted) return reject(signal.reason);
      signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
      const { pathname, search } = new URL(String(input instanceof Request ? input.url : input));
      const req = Object.assign(new EventEmitter(), {
        method: init?.method ?? 'GET',
        url: pathname + search,
        headers: init?.headers ?? {},
      });
      let head: ResponseInit = {};
      const res = {
        writableEnded: false,
        writeHead: (status: number, headers: Record<string, string>) => (head = { status, headers }),
        end(text?: string) {
          res.writableEnded = true;
          resolve(new Response(text ?? null, head));
        },
      };
      handler(req as never, res as never);
      if (typeof init?.body === 'string') req.emit('data', Buffer.from(init.body));
      req.emit('end');
    });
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
    ({ server, sim, url } = await startTestVenueServer({
      host: '127.0.0.1',
      port: 0,
      appEnv: 'test',
      chainId: 84532,
      mergesSameId: false,
    }));
    await seedTestVenueUnsigned(sim);
  });
  afterAll(
    () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  );

  const connectVenue = () => HttpUserVenue.connect({ baseUrl: url, timeoutMs: 5000, fetch: askDirectly(testVenueHandler(sim)) });

  let door: UserVenueDoor;
  let store: InMemoryEngineProtectionStore;
  let p: VenueProtections;
  let exits: VenueEntryExits;
  let exitStore: InMemoryEntryExitStore;
  let told: string[] = [];
  let busDown = false;
  let ahead = 0;
  let handOverMs = 10_000;
  let n = 0;
  const id = (tag: string) => `${tag}-${(n += 1)}`;
  let identity: Principal['tier'] | 'unreadable' = 'basic';
  let freeze = new MemoryFreezeRead();
  const liveTier = async () => {
    if (identity === 'unreadable') throw new Error('TEST: identity is down');
    return identity;
  };

  async function send(prepared: { actionKey: string; prepared: PreparedVenueAction }) {
    return door.submit(person, prepared.actionKey, await signed(prepared.prepared));
  }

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
      now: () => new Date(testNowMs),
      recoverSigner,
    } as never);
  }

  function build(keySeed = 'intafaced unit TEST protection seed') {
    const keys = new InMemoryServerAgentKeyStore();
    const now = () => new Date(testNowMs + ahead);
    exitStore = new InMemoryEntryExitStore();
    exits = new VenueEntryExits({
      door,
      store: exitStore,
      keys: new ServerAgentKeys({ store: keys, keySeed, now }),
      notices: {
        failed: async (e, moment) => {
          if (busDown) throw new Error('TEST: the bus is down');
          told.push(
            `${moment === 'open' ? 'still trying: ' : ''}${e.kind} ${formatAmount(e.triggerPrice)}: ${formatAmount(e.unprotected)} of ${e.symbol}`,
          );
        },
      },
      closeSlippageBps: CLOSE_BPS,
      liveTier,
      freeze,
      now,
    });
    p = new VenueProtections({
      door,
      store,
      entryExits: exits,
      keys,
      keySeed,
      closeSlippageBps: CLOSE_BPS,
      liveTier,
      freeze,
      now,
      handOverMs,
      notices: {
        uncovered: async ({ goesOn, symbol, triggerPrice, amount }) => {
          if (busDown) throw new Error('TEST: the bus is down');
          const said = `${goesOn ? 'open' : 'ended'}: ${formatAmount(amount)} of ${symbol} without its stop at ${formatAmount(triggerPrice)}`;
          if (!told.includes(said)) told.push(said);
        },
      },
    });
  }

  beforeEach(async () => {
    ahead = 0;
    handOverMs = 10_000;
    told = [];
    busDown = false;
    sim.setMark(ETH, a('3000'));
    sim.setIndex(ETH, a('3000'));
    await seedTestVenueUnsigned(sim);
    door = doorOn(() => connectVenue());
    identity = 'basic';
    freeze = new MemoryFreezeRead();
    store = new InMemoryEngineProtectionStore();
    build();
  });

  /** Leverage and the builder fee only prepare the account, so they go in unsigned, as does the order `flat` clears it with. */
  function allowTrading(account: UserVenueAccount) {
    for (const intent of [
      { kind: 'update_leverage', symbol: ETH, leverageBps: 50_000, marginMode: 'isolated' },
      { kind: 'approve_builder_fee', builder: BUILDER, maxFeeBps: a('1') },
    ] as const)
      expect(sim.testApplyUnsigned(account, { role: 'owner', address: owner }, intent)).toMatchObject({ definite: true, accepted: true });
  }

  function openMarket(account: UserVenueAccount, order: Pick<PlaceUserOrderIntent, 'side' | 'amount' | 'price' | 'clientOrderKey'>) {
    expect(
      sim.testApplyUnsigned(
        account,
        { role: 'owner', address: owner },
        { kind: 'place_order', symbol: ETH, type: 'market', timeInForce: 'IOC', reduceOnly: false, builderFee: null, ...order },
      ),
    ).toMatchObject({ definite: true, accepted: true });
  }

  async function long(size: string) {
    tickClock(1_000);
    const entryKey = `order:${owner}:${id('open')}`;
    const account = await door.account(owner);
    sim.deposit(account, 'USDC', a('100000'), `chain:protections:${id('d')}`);
    allowTrading(account);
    openMarket(account, { side: 'buy', amount: a(size), price: a('3100'), clientOrderKey: entryKey });
    return entryKey;
  }

  async function short(size: string) {
    const account = await door.account(owner);
    sim.deposit(account, 'USDC', a('100000'), `chain:protections:${id('d')}`);
    allowTrading(account);
    openMarket(account, { side: 'sell', amount: a(size), price: a('2900'), clientOrderKey: `order:${owner}:${id('open')}` });
  }

  async function flat() {
    tickClock(1_000);
    const account = await door.account(owner);
    const pos = (await sim.positions(account)).value.find((x) => x.symbol === ETH);
    if (!pos) return;
    sim.testApplyUnsigned(
      account,
      { role: 'owner', address: owner },
      {
        kind: 'place_order',
        symbol: ETH,
        side: pos.side === 'long' ? 'sell' : 'buy',
        type: 'market',
        amount: pos.size,
        price: pos.side === 'long' ? a('2500') : a('3500'),
        timeInForce: 'IOC',
        reduceOnly: true,
        clientOrderKey: `order:${owner}:${id('flat')}`,
        builderFee: null,
      },
    );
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

  // Catches: a take profit limit sent at market or as IOC, or listed back without its limit; the kind maps to the venue's order fields in code no schema checks.
  it('#16156: a take profit at a limit rests on the venue as its trigger order, sent as a resting limit at the typed price, and is listed back with that price', async () => {
    await flat();
    await long('1');
    const made = await p.create(person, base({ kind: 'take_profit_limit', triggerPrice: '3100', limitPrice: '3095' }), REGION);
    if (made.restsOn !== 'venue') throw new Error('expected the venue');
    expect(made.prepared.intent).toMatchObject({
      kind: 'place_order',
      type: 'limit',
      price: a('3095'),
      timeInForce: 'GTC',
      reduceOnly: true,
      trigger: { role: 'take_profit', source: 'mark', price: a('3100') },
    });
    expect((await send(made)).outcome).toMatchObject({ accepted: true, order: { status: 'open' } });
    const listed = (await p.list(person, owner)).find((v) => v.actionKey === made.actionKey)!;
    expect(listed).toMatchObject({
      kind: 'take_profit_limit',
      role: 'take_profit',
      restsOn: 'venue',
      status: 'armed',
      triggerPrice: '3100',
      limitPrice: '3095',
    });
    expect(await refused(p.create(person, base({ kind: 'take_profit_limit', triggerPrice: '3100' }), REGION))).toMatchObject({
      code: 'trade.protection_request_invalid',
    });
    expect(
      await refused(p.create(person, base({ kind: 'take_profit_limit', triggerPrice: '2900', limitPrice: '2895' }), REGION)),
    ).toMatchObject({
      code: 'trade.protection_wrong_side',
    });
  });

  it('lists armed venue protections from one openOrders read without N+1 orderByClientId calls', async () => {
    await flat();
    await long('1');
    for (const [kind, triggerPrice] of [
      ['stop_loss', '2900'],
      ['take_profit', '3100'],
    ] as const) {
      const made = await p.create(person, base({ kind, triggerPrice }), REGION);
      if (made.restsOn !== 'venue') throw new Error('expected the venue');
      expect((await send(made)).outcome).toMatchObject({ accepted: true, order: { status: 'open' } });
    }
    const openSpy = vi.spyOn(sim, 'openOrders');
    const byIdSpy = vi.spyOn(sim, 'orderByClientId');
    try {
      const listed = await p.list(person, owner);
      expect(listed.map((v) => [v.kind, v.status, v.triggerPrice]).sort()).toEqual([
        ['stop_loss', 'armed', '2900'],
        ['take_profit', 'armed', '3100'],
      ]);
      expect(openSpy).toHaveBeenCalledTimes(1);
      expect(byIdSpy).not.toHaveBeenCalled();
      // Catches: every screen that asks which stops our service holds having all orders of the account read at the venue, every two seconds.
      const web = Fastify();
      attachProtectionRoutes(web, p, { requirePrincipal: () => person, requireTradeJurisdiction: () => true });
      const held = await web.inject({ url: `/api/v1/venue/protections?owner=${owner}&restsOn=engine` });
      await web.close();
      expect(held.statusCode).toBe(200);
      expect(held.json().protections.filter((v: { restsOn: string }) => v.restsOn === 'venue')).toEqual([]);
      expect(openSpy).toHaveBeenCalledTimes(1);
      expect(byIdSpy).not.toHaveBeenCalled();
    } finally {
      openSpy.mockRestore();
      byIdSpy.mockRestore();
    }
  });

  it("on a venue whose trades a session key signs, a stop loss and a take profit are prepared for the person's session key, which signs them with no wallet prompt", async () => {
    await flat();
    await long('1');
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
    // Catches: a "no" to a program or a sub-account that comes after the stops have ended and the permission is gone.
    const no = { code: 'scope.interactive_only' };
    const program = { ...person, kid: 'key-1' } as Principal;
    await expect(p.create(program, base({ kind: 'trailing_stop', trailingDistance: '900' }), REGION)).rejects.toMatchObject(no);
    await expect(p.cancel(program, made.protection.id)).rejects.toMatchObject(no);
    for (const other of [program, { ...person, sub_account: 'sub-1' } as Principal])
      await expect(p.revokeAgent(other, owner)).rejects.toMatchObject(no);
    expect(await p.agent(person, owner)).toMatchObject({ approved: true });
    for (const restsOn of [undefined, 'engine'] as const)
      expect((await p.list(person, owner, restsOn)).find((v) => v.id === made.protection.id)).toMatchObject({ status: 'armed' });
    sim.setMark(ETH, a('3100'));
    await p.tick();
    expect((await p.list(person, owner)).find((v) => v.id === made.protection.id)).toMatchObject({ currentTrigger: '3050' });
    sim.setMark(ETH, a('3040'));
    const other = new VenueProtections({
      door,
      store,
      entryExits: exits,
      keySeed: 'intafaced unit TEST protection seed',
      closeSlippageBps: CLOSE_BPS,
      liveTier,
      freeze,
      now: () => new Date(testNowMs),
    });
    const [x, y] = await Promise.all([p.tick(), other.tick()]);
    expect(x.fired + y.fired).toBe(1);
    const done = (await p.list(person, owner)).find((v) => v.id === made.protection.id)!;
    expect(done).toMatchObject({ status: 'filled' });
    const account = await door.account(owner);
    const cloid = venueClientOrderId(account.venueId, `protection:fire:${owner}:${made.protection.clientOrderId}`);
    expect((await sim.fills(account, new Date(0))).value.filter((f) => f.venueClientOrderId === cloid)).toHaveLength(1);
    expect((await sim.positions(account)).value.find((x2) => x2.symbol === ETH)).toBeUndefined();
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
    let holds = 0;
    door = doorOn(async () => {
      const inner = await connectVenue();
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

    const stop = base({ kind: 'stop_market', triggerSource: 'index', triggerPrice: '2900' });
    holds = 1;
    await expect(p.create(person, stop, REGION)).rejects.toMatchObject({ refusal: { code: 'venue_down', retryAfterSeconds: 9 } });
    expect((await store.listForOwner(USER, owner)).filter((r) => r.clientKey === stop.clientOrderId)).toHaveLength(0);
    const armed = await p.create(person, stop, REGION);
    if (armed.restsOn !== 'engine') throw new Error('expected the engine');
    const again = await p.create(person, stop, REGION);
    if (again.restsOn !== 'engine') throw new Error('expected the engine');
    expect(again.protection.id).toBe(armed.protection.id);
    expect((await store.listForOwner(USER, owner)).filter((r) => r.clientKey === stop.clientOrderId)).toHaveLength(1);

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
    const below = { ...person, tier: 'none' } as Principal;
    await expect(p.create(below, base({ kind: 'trailing_stop', trailingDistance: '20' }), REGION)).rejects.toMatchObject({
      code: 'tier.insufficient',
    });
    expect(store.rows.size).toBe(0);
    const account = await door.account(owner);
    const fills = async () => (await sim.fills(account, new Date(0))).value.length;
    const first = await p.create(person, base({ kind: 'stop_market', triggerSource: 'index', triggerPrice: '2900' }), REGION);
    if (first.restsOn !== 'engine') throw new Error('expected the engine');
    const before = await fills();
    identity = 'unreadable';
    sim.setIndex(ETH, a('2890'));
    await p.tick();
    expect((await store.get(USER, first.protection.id))!.status).toBe('firing');
    expect((await p.list(person, owner)).find((v) => v.id === first.protection.id)).toMatchObject({
      status: 'triggered',
      failure: 'our engine could not send the closing order (TEST: identity is down); it tries again on every pass',
    });
    expect(await fills()).toBe(before);
    identity = 'none';
    await p.tick();
    const failed = (await store.get(USER, first.protection.id))!;
    expect(failed.status).toBe('failed');
    expect(failed.failure).toMatch(/^your verification level no longer allows an order/);
    expect(await fills()).toBe(before);
    expect((await sim.positions(account)).value.find((x) => x.symbol === ETH)).toMatchObject({ size: a('1') });
    identity = 'basic';
    sim.setIndex(ETH, a('3000'));
    const second = await p.create(person, base({ kind: 'stop_market', triggerSource: 'index', triggerPrice: '2900' }), REGION);
    if (second.restsOn !== 'engine') throw new Error('expected the engine');
    sim.setIndex(ETH, a('2890'));
    await p.tick();
    expect((await store.get(USER, second.protection.id))!.status).toBe('fired');
  });

  // Catches: whoever got in taking off a stop that our engine watches, in a frozen account or while nobody can say whether it is frozen.
  it('a stop that our engine watches can’t be taken off while the account is frozen, nor where nobody can say', async () => {
    await flat();
    await long('1');
    await send(await p.prepareAgent(person, owner)).catch(() => undefined);
    const stop = await p.create(person, base({ kind: 'stop_market', triggerSource: 'index', triggerPrice: '2900' }), REGION);
    if (stop.restsOn !== 'engine') throw new Error('expected the engine');
    const { id: one } = stop.protection;
    freeze.frozenUsers.add(USER);
    await expect(p.cancel(person, one)).rejects.toMatchObject({ code: 'trade.account_frozen_self', status: 423 });
    freeze.frozenUsers.clear();
    freeze.down = true;
    await expect(p.cancel(person, one)).rejects.toMatchObject({ code: 'trade.freeze_unavailable', status: 503 });
    expect((await store.get(USER, one))!.status).toBe('armed');
    freeze.down = false;
    expect(await p.cancel(person, one)).toMatchObject({ status: 'cancelled' });
    // What is over is told as before, whoever asks.
    freeze.down = true;
    expect(await p.cancel(person, one)).toMatchObject({ status: 'cancelled' });
    freeze.down = false;
  });

  it('a stop still closes while the account is frozen, and in a region where trading has closed our engine sends nothing', async () => {
    await flat();
    await long('1');
    await send(await p.prepareAgent(person, owner)).catch(() => undefined);
    const account = await door.account(owner);
    const fills = async () => (await sim.fills(account, new Date(0))).value.length;
    const before = await fills();
    const stop = await p.create(person, base({ kind: 'stop_market', triggerSource: 'index', triggerPrice: '2900' }), REGION);
    if (stop.restsOn !== 'engine') throw new Error('expected the engine');
    freeze.frozenUsers.add(USER);
    sim.setIndex(ETH, a('2890'));
    await p.tick();
    expect(await store.get(USER, stop.protection.id)).toMatchObject({ status: 'fired', failure: null });
    expect(await fills()).toBeGreaterThan(before);
    expect((await sim.positions(account)).value.find((x) => x.symbol === ETH && x.size !== a('0'))).toBeUndefined();
    await long('1');
    const between = await fills();
    const spy = vi.spyOn(door, 'orderByKey').mockRejectedValueOnce(new Error('TEST: the order store is down'));
    await expect(p.list(person, owner)).rejects.toThrow('TEST: the order store is down');
    spy.mockRestore();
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
    expect(await fills()).toBe(between);
    expect((await sim.positions(account)).value.find((x) => x.symbol === ETH)).toMatchObject({ size: a('1') });
  });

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
      now: () => new Date(testNowMs),
    });
    await expect(blank.create(person, base({ kind: 'stop_loss', triggerPrice: '2900' }), REGION)).rejects.toMatchObject({
      code: 'trade.close_slippage_unset',
    });
    expect(store.rows.size).toBe(0);
    const blankDoor = new UserVenueDoor({
      connect: () => connectVenue(),
      appEnv: 'test',
      store: new InMemoryPreparedActionStore(),
      stepUp: { check: async () => ({ ok: true }) } as never,
      builder: { address: BUILDER, feeBps: a('1') },
      listings: new StoreVenueRoutingGate(listedTestStore([ETH])),
      slippageCapBps: 50,
      closeSlippageBps: null,
      ordersPageMax: 100,
      now: () => new Date(testNowMs),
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

  // Catches: a stop for a position that grew placed beside the ones it had, or refused because one of them rests, so that the old ones stay.
  it('a new stop takes the place of every stop the position had, also after the position grew', async () => {
    await flat();
    await long('1');
    const stop = async (quantity: string, triggerPrice: string, replaces?: string | string[]) => {
      const made = await p.create(person, base({ kind: 'stop_loss', quantity, triggerPrice, replaces }), REGION);
      if (made.restsOn !== 'venue') throw new Error('expected the venue');
      expect((await send(made)).outcome).toMatchObject({ accepted: true });
      const order = made.prepared.intent;
      if (order.kind !== 'place_order') throw new Error('expected one order');
      return { id: made.prepared.venueClientOrderId!, key: order.clientOrderKey };
    };
    const first = await stop('1', '2900');
    await long('1');
    const second = await stop('2', '2880');
    await expect(stop('2', '2950', first.id)).rejects.toMatchObject({ code: 'trade.venue_whole_close_taken' });
    await expect(stop('2', '2950', [first.id, second.id, '0xgone'])).rejects.toMatchObject({ code: 'trade.trigger_not_resting' });
    const third = await stop('2', '2950', [first.id, second.id]);
    for (const { key } of [first, second]) {
      const gone = await door.prepare(person, {
        owner,
        signer: { role: 'owner', address: owner },
        intent: { kind: 'cancel_order', symbol: ETH, clientOrderKey: key },
        actionKey: `cancel:${key}`,
      });
      expect((await send(gone)).outcome).toMatchObject({ accepted: true });
    }
    const resting = (await sim.openOrders(await door.account(owner))).value.filter((o) => o.symbol === ETH && o.trigger);
    expect(resting.map((o) => [o.venueClientOrderId, o.amount])).toEqual([[third.id, a('2')]]);
    await flat();
  });

  it('#11070: one press moves the stop to the fee-adjusted breakeven, and the venue then holds exactly one reduce-only stop there', async () => {
    await flat();
    const account = await door.account(owner);
    const fees = (await sim.markets(account)).value.find((m) => m.symbol === ETH)!;
    sim.setMarketFees(ETH, { makerFeeBps: { known: true, value: a('1.5') }, takerFeeBps: { known: true, value: a('4.5') } });
    try {
      const openedFrom = new Date(testNowMs + 500);
      await long('2');
      await expect(p.breakeven(person, { owner, symbol: ETH, clientOrderId: id('be') })).rejects.toMatchObject({
        code: 'trade.protection_wrong_side',
      });
      sim.setMark(ETH, a('3200'));
      const before = await p.create(person, base({ kind: 'stop_loss', quantity: '2', triggerPrice: '2900' }), REGION);
      if (before.restsOn !== 'venue') throw new Error('expected the venue');
      expect((await send(before)).outcome).toMatchObject({ accepted: true });

      const clientOrderId = id('be');
      const first = await p.breakeven(person, { owner, symbol: ETH, clientOrderId });
      expect(first.steps.map((s) => s.does)).toEqual(['place_stop']);
      expect(first.replaces).toEqual([before.prepared.venueClientOrderId!.toLowerCase()]);
      expect(first.next).toBe('call_again');
      for (const step of first.steps) expect((await send(step)).outcome).toMatchObject({ definite: true, accepted: true });
      const press = await p.breakeven(person, { owner, symbol: ETH, clientOrderId });
      expect(press.triggerPrice).toBe(first.triggerPrice);
      expect(press.steps.map((s) => s.does)).toEqual(['cancel_stop']);
      expect(press.replaces).toEqual(first.replaces);
      expect(press.next).toBe('done');
      for (const answer of [first, press]) expect(breakevenAnswerSchema.safeParse(encodeVenueWire(answer)).success).toBe(true);
      expect(first.steps[0]!.prepared.intent).toMatchObject({
        kind: 'place_order',
        side: 'sell',
        amount: a('2'),
        reduceOnly: true,
        trigger: { price: a(press.triggerPrice), source: 'mark', role: 'stop_loss' },
      });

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

      const again = await p.breakeven(person, { owner, symbol: ETH, clientOrderId: id('be') });
      expect(again.steps).toEqual([]);
      expect(again.triggerPrice).toBe(press.triggerPrice);

      // Catches: a stop that stands above the opening price, and that somebody else's program brings back down to it.
      const program = { ...person, kid: 'key-1' } as Principal;
      expect((await p.breakeven(program, { owner, symbol: ETH, clientOrderId: id('be') })).steps).toEqual([]);
      const up = { owner, symbol: ETH, venueClientOrderId: resting[0]!.venueClientOrderId!, triggerPrice: '3150' };
      expect((await send(await p.move(person, up))).outcome).toMatchObject({ accepted: true });
      await expect(p.breakeven(program, { owner, symbol: ETH, clientOrderId: id('be') })).rejects.toMatchObject({
        cause: { code: 'scope.interactive_only' },
      });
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
      const below = { ...person, tier: 'none' } as Principal;
      await expect(p.move(below, { owner, symbol: ETH, venueClientOrderId: tpId, triggerPrice: '3150' })).rejects.toMatchObject({
        code: 'tier.insufficient',
      });
      // Catches: a stop that somebody else's program moves away from the price.
      const program = { ...person, kid: 'key-1' } as Principal;
      const slId = sl.prepared.venueClientOrderId!;
      await expect(p.move(program, { owner, symbol: ETH, venueClientOrderId: slId, triggerPrice: '2899' })).rejects.toMatchObject({
        cause: { code: 'scope.interactive_only' },
      });
      const web = Fastify();
      attachProtectionRoutes(web, p, { requirePrincipal: () => program, requireTradeJurisdiction: () => true });
      const payload = { owner, symbol: ETH, venueClientOrderId: slId, triggerPrice: '2899' };
      const told = await web.inject({ method: 'POST', url: '/api/v1/venue/protections/move', payload });
      expect([told.statusCode, told.json()]).toMatchObject([
        403,
        { intafacedCode: 'scope.interactive_only', message: 'An API key can make this stricter, not looser. Change this in the app.' },
      ]);
      await web.close();
      expect(await p.move(program, { owner, symbol: ETH, venueClientOrderId: slId, triggerPrice: '2950' })).toMatchObject({
        role: 'stop_loss',
        triggerPrice: '2950',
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
      const again = await p.move(person, { owner, symbol: ETH, venueClientOrderId: tpId, triggerPrice: '3150' });
      expect(again.actionKey).toBe(moved.actionKey);
      expect(again.reused).toBe(true);
      expect((await send(moved)).outcome).toMatchObject({ definite: true, accepted: true });
      const resting = (await sim.openOrders(account)).value.filter((o) => o.symbol === ETH && o.trigger);
      expect(resting.filter((o) => o.trigger!.role === 'take_profit').map((o) => [o.venueClientOrderId, o.trigger!.price])).toEqual([
        [tpId, a('3150')],
      ]);
      expect(resting.filter((o) => o.trigger!.role === 'stop_loss')).toHaveLength(1);

      const wrong = await refused(
        p.move(person, { owner, symbol: ETH, venueClientOrderId: sl.prepared.venueClientOrderId!, triggerPrice: '3050' }),
      );
      expect(wrong.code).toBe('trade.protection_wrong_side');
      expect(wrong.message).toMatch(/now 3000\): it must be below it\. Nothing was moved\./);
      expect((await refused(p.move(person, { owner, symbol: ETH, venueClientOrderId: '0xabc', triggerPrice: '2950' }))).code).toBe(
        'trade.trigger_not_resting',
      );
    } finally {
      await flat();
    }
  });

  // Catches: a lost reply being treated as if the trader had withdrawn the move before signing it.
  it('a signed stop move with no reply cannot be withdrawn or prepared as a second move', async () => {
    const venue = await connectVenue();
    const submit = venue.submit.bind(venue);
    let moves = 0;
    vi.spyOn(venue, 'submit').mockImplementation(async (prepared, signature) => {
      if (prepared.intent.kind !== 'move_trigger') return submit(prepared, signature);
      moves++;
      return { definite: false, reason: 'timeout' } as const;
    });
    door = doorOn(async () => venue);
    build();
    await flat();
    await long('1');
    const sl = await p.create(person, base({ kind: 'stop_loss', triggerPrice: '2900' }), REGION);
    if (sl.restsOn !== 'venue') throw new Error('expected the venue');
    expect((await send(sl)).outcome).toMatchObject({ accepted: true });
    const venueClientOrderId = sl.prepared.venueClientOrderId!;
    const move = () => p.move(person, { owner, symbol: ETH, venueClientOrderId, triggerPrice: '2950' });
    try {
      const first = await move();
      expect((await send(first)).outcome).toMatchObject({ definite: false });
      expect(await door.withdrawUnsent(person, first.actionKey)).toBe('signed');
      const again = await move();
      expect(again.actionKey).toBe(first.actionKey);
      expect(again.reused).toBe(true);
      expect(moves).toBe(1);
    } finally {
      await flat();
    }
  });

  // Catches: a stop move that never left keeping its name, so the same move pressed again is refused for as long as the stop stands.
  it('a stop move withdrawn before it was signed can be made again at the same price, and moves the stop once', async () => {
    await flat();
    await long('1');
    const account = await door.account(owner);
    const sl = await p.create(person, base({ kind: 'stop_loss', triggerPrice: '2900' }), REGION);
    if (sl.restsOn !== 'venue') throw new Error('expected the venue');
    expect((await send(sl)).outcome).toMatchObject({ accepted: true });
    const slId = sl.prepared.venueClientOrderId!;
    const stops = async () =>
      (await sim.openOrders(account)).value
        .filter((o) => o.symbol === ETH && o.trigger)
        .map((o) => [o.venueClientOrderId, o.trigger!.price]);
    const move = (triggerPrice: string) => p.move(person, { owner, symbol: ETH, venueClientOrderId: slId, triggerPrice });
    try {
      const lost = await move('2950');
      expect(await door.withdrawUnsent(person, lost.actionKey)).toBe('withdrawn');
      const [again, otherTab] = await Promise.all([move('2950'), move('2950')]);
      expect(again.actionKey).not.toBe(lost.actionKey);
      expect(otherTab.actionKey).toBe(again.actionKey);
      expect((await send(again)).outcome).toMatchObject({ definite: true, accepted: true });
      expect(await stops()).toEqual([[slId, a('2950')]]);
      // Move away first, so a late submit of the original move would be observable.
      expect((await send(await move('2900'))).outcome).toMatchObject({ accepted: true });
      expect(await send(lost)).toMatchObject({ replayed: true, outcome: { definite: true, accepted: false } });
      expect(await stops()).toEqual([[slId, a('2900')]]);
      // A fresh move back to the same price still works.
      expect((await send(await move('2950'))).outcome).toMatchObject({ accepted: true });
      expect(await stops()).toEqual([[slId, a('2950')]]);
    } finally {
      await flat();
    }
  });

  it('#13878: where the venue moves none in place, a dragged take profit is placed anew beside it, then the old one cancelled; a refused placement leaves the old one', async () => {
    sim.declareMovesTriggersInPlace(false);
    door = doorOn(() => connectVenue());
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
      expect((await p.move(person, { owner, symbol: ETH, venueClientOrderId: tpId, triggerPrice: '3150' })).actionKey).toBe(
        placed.actionKey,
      );
      expect((await send(placed)).outcome).toMatchObject({ definite: true, accepted: true });
      const newId = placed.prepared.venueClientOrderId!;
      expect(await waiting('take_profit')).toEqual([
        [tpId, a('3100')],
        [newId, a('3150')],
      ]);
      const cancel = await p.move(person, { owner, symbol: ETH, venueClientOrderId: tpId, triggerPrice: '3150' });
      expect(cancel).toMatchObject({ does: 'cancel', next: 'done' });
      expect(cancel.prepared.intent).toMatchObject({ kind: 'cancel_order', symbol: ETH });
      expect((await send(cancel)).outcome).toMatchObject({ definite: true, accepted: true });
      expect(await waiting('take_profit')).toEqual([[newId, a('3150')]]);
      expect(await waiting('stop_loss')).toEqual([[slId, a('2900')]]);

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

  // Catches: a stop or target moved by placing it anew missing from the list of exits, so the app says the position has no stop while the venue holds it; only the venue's orders beside our list show it.
  it('an exit moved by placing it anew is listed at its new price, after a refused try too, and the list names the order that cancels it', async () => {
    sim.declareMovesTriggersInPlace(false);
    door = doorOn(() => connectVenue());
    build();
    await flat();
    await long('1');
    const account = await door.account(owner);
    const armed = async () =>
      (await p.list(person, owner))
        .filter((v) => v.symbol === ETH && v.status === 'armed')
        .map(({ kind, role, triggerPrice, limitPrice, venueClientOrderId }) => ({
          kind,
          role,
          triggerPrice,
          limitPrice,
          venueClientOrderId,
        }));
    const waiting = async () =>
      (await sim.openOrders(account)).value
        .filter((o) => o.symbol === ETH && o.trigger?.state === 'waiting')
        .map((o) => o.venueClientOrderId);
    const refuseMoves = (reason: string | null) =>
      fetch(`${url}/test/account-switches`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(encodeVenueWire({ owner, refuseTriggerMoves: reason })),
      });
    const moveTo = async (venueClientOrderId: string, triggerPrice: string, who = person) => {
      const ask = () => p.move(who, { owner, symbol: ETH, venueClientOrderId, triggerPrice });
      const placed = await ask();
      expect((await send(placed)).outcome).toMatchObject({ accepted: true });
      const cancel = await ask();
      expect(cancel.does).toBe('cancel');
      expect((await send(cancel)).outcome).toMatchObject({ accepted: true });
      return placed.prepared.venueClientOrderId!;
    };
    const program = { ...person, kid: 'key-1' } as Principal;
    try {
      // Catches: a program with a key that puts the stop of a part closer, and is then told for ever that it can't take the old one back.
      const part = await p.create(person, base({ kind: 'stop_loss', quantity: '0.4', triggerPrice: '2900' }), REGION);
      if (part.restsOn !== 'venue') throw new Error('expected the venue');
      expect((await send(part)).outcome).toMatchObject({ accepted: true });
      const closer = await moveTo(part.prepared.venueClientOrderId!, '2950', program);
      expect(await waiting()).toEqual([closer]);
      await expect(moveTo(closer, '2940', program)).rejects.toMatchObject({ cause: { code: 'scope.interactive_only' } });
      await moveTo(closer, '2940');
      await flat();
      await long('1');
      for (const [kind, triggerPrice, limitPrice, to, limit] of [
        ['stop_loss', '2900', null, '2950', null],
        ['stop_limit', '2900', '2890', '2950', '2940'],
        ['take_profit', '3100', null, '3150', null],
        ['take_profit_limit', '10000', '9990.5', '10050', '10041'],
      ] as const) {
        const made = await p.create(person, base({ kind, triggerPrice, ...(limitPrice ? { limitPrice } : {}) }), REGION);
        if (made.restsOn !== 'venue') throw new Error('expected the venue');
        expect((await send(made)).outcome).toMatchObject({ accepted: true });
        const role = kind.startsWith('stop') ? 'stop_loss' : 'take_profit';
        expect((await refuseMoves('TEST: the venue refuses this change')).status).toBe(200);
        const tried = await p.move(person, {
          owner,
          symbol: ETH,
          venueClientOrderId: made.prepared.venueClientOrderId!,
          triggerPrice: to,
        });
        expect((await send(tried)).outcome).toMatchObject({ accepted: false });
        expect((await armed()).map((v) => v.triggerPrice)).toEqual([triggerPrice]);
        expect((await refuseMoves(null)).status).toBe(200);

        const movedId = await moveTo(made.prepared.venueClientOrderId!, to);
        expect(await armed()).toEqual([{ kind, role, triggerPrice: to, limitPrice: limit, venueClientOrderId: movedId }]);
        const againAt = role === 'stop_loss' ? '2925' : '3125';
        const againId = await moveTo(movedId, againAt);
        expect((await armed()).map((v) => [v.kind, v.triggerPrice, v.venueClientOrderId])).toEqual([[kind, againAt, againId]]);

        const [last] = (await p.list(person, owner)).filter((v) => v.status === 'armed');
        const cancel = await door.prepare(person, {
          owner,
          signer: { role: 'owner', address: owner },
          intent: { kind: 'cancel_order', symbol: ETH, clientOrderKey: last!.actionKey! },
          removesStop: true,
        });
        expect((await send(cancel)).outcome).toMatchObject({ accepted: true });
        expect([await waiting(), await armed()]).toEqual([[], []]);
      }
    } finally {
      await refuseMoves(null);
      sim.declareMovesTriggersInPlace(true);
      await flat();
    }
  });

  // Catches: a move whose second step was refused leaving two stops that no later move can clear, or a move back to a price whose order is gone cancelling the one that still rests; only the venue's orders after each signed step show either.
  it('a move left halfway is finished by the next move of either order, with one order at the end and never none on the way', async () => {
    sim.declareMovesTriggersInPlace(false);
    door = doorOn(() => connectVenue());
    build();
    const account = await door.account(owner);
    try {
      for (const [kind, role, prices] of [
        ['stop_loss', 'stop_loss', ['2900', '2950', '2925', '2930', '2940']],
        ['stop_limit', 'stop_loss', ['2900', '2950', '2925', '2930', '2940']],
        ['take_profit', 'take_profit', ['3100', '3150', '3125', '3130', '3140']],
      ] as const) {
        await flat();
        await long('1');
        const waiting = async () =>
          (await sim.openOrders(account)).value
            .filter((o) => o.symbol === ETH && o.trigger?.state === 'waiting')
            .map((o) => ({ id: o.venueClientOrderId!, at: formatAmount(o.trigger!.price), role: o.trigger!.role }));
        const at = async () => (await waiting()).map((o) => o.at).sort();
        const idAt = async (price: string) => (await waiting()).find((o) => o.at === price)!.id;
        const step = async (venueClientOrderId: string, triggerPrice: string) => {
          const asked = await p.move(person, { owner, symbol: ETH, venueClientOrderId, triggerPrice });
          expect(triggerMoveAnswerSchema.safeParse(encodeVenueWire(asked)).success).toBe(true);
          expect((await send(asked)).outcome).toMatchObject({ definite: true, accepted: true });
          return { does: asked.does, next: asked.next, rest: await at() };
        };
        const [first, second, third, fourth, fifth] = prices;
        const limit = kind === 'stop_limit' ? { limitPrice: '2890' } : {};
        const made = await p.create(person, base({ kind, triggerPrice: first, ...limit }), REGION);
        expect((await send(made as never)).outcome).toMatchObject({ accepted: true });

        const old = await idAt(first);
        expect(await step(old, second)).toEqual({ does: 'place', next: 'call_again', rest: [first, second].sort() });
        const halfway = await idAt(second);
        expect([await step(halfway, third), await step(halfway, third), await step(halfway, third)]).toEqual([
          { does: 'cancel', next: 'call_again', rest: [second] },
          { does: 'place', next: 'call_again', rest: [second, third].sort() },
          { does: 'cancel', next: 'done', rest: [third] },
        ]);

        const kept = await idAt(third);
        expect((await step(kept, fourth)).rest).toEqual([third, fourth].sort());
        expect([await step(kept, fifth), await step(kept, fifth)]).toEqual([
          { does: 'cancel', next: 'call_again', rest: [third] },
          { does: 'place', next: 'call_again', rest: [third, fifth].sort() },
        ]);
        expect([await step(kept, fourth), await step(kept, fourth), await step(kept, fourth)]).toEqual([
          { does: 'cancel', next: 'call_again', rest: [third] },
          { does: 'place', next: 'call_again', rest: [third, fourth].sort() },
          { does: 'cancel', next: 'done', rest: [fourth] },
        ]);
        expect((await waiting()).map((o) => o.role)).toEqual([role]);
        const last = (await p.list(person, owner)).find((v) => v.status === 'armed')!;
        const off = await door.prepare(person, {
          owner,
          signer: { role: 'owner', address: owner },
          intent: { kind: 'cancel_order', symbol: ETH, clientOrderKey: last.actionKey! },
          removesStop: true,
        });
        expect((await send(off)).outcome).toMatchObject({ accepted: true });
        expect(await waiting()).toEqual([]);
      }
    } finally {
      sim.declareMovesTriggersInPlace(true);
      await flat();
    }
  });

  // Catches: a stop moved with the size it was placed for after a part has closed: a venue refuses it as more than is open, and the stop can't be moved any more.
  it('a stop moved after a part has closed is placed for what is open now, also when more closes halfway, and the stop never covers less', async () => {
    sim.declareMovesTriggersInPlace(false);
    door = doorOn(() => connectVenue());
    build();
    const account = await door.account(owner);
    const stops = async () =>
      (await sim.openOrders(account)).value
        .filter((o) => o.symbol === ETH && o.trigger?.role === 'stop_loss' && o.trigger.state === 'waiting')
        .map((o) => [formatAmount(o.trigger!.price), formatAmount(o.remaining)])
        .sort();
    const closePart = async (amount: string) => {
      const part = await door.prepare(person, {
        owner,
        signer: { role: 'owner', address: owner },
        intent: {
          kind: 'place_order',
          symbol: ETH,
          side: 'sell',
          type: 'market',
          amount: a(amount),
          price: a('2500'),
          timeInForce: 'IOC',
          reduceOnly: true,
          clientOrderKey: `order:${owner}:${id('part')}`,
          builderFee: null,
        },
      });
      expect((await send(part)).outcome).toMatchObject({ definite: true, accepted: true });
    };
    try {
      await flat();
      await long('1');
      const made = await p.create(person, base({ kind: 'stop_loss', triggerPrice: '2900' }), REGION);
      if (made.restsOn !== 'venue') throw new Error('expected the venue');
      expect((await send(made)).outcome).toMatchObject({ accepted: true });
      const step = async () => {
        const asked = await p.move(person, {
          owner,
          symbol: ETH,
          venueClientOrderId: made.prepared.venueClientOrderId!,
          triggerPrice: '2950',
        });
        expect((await send(asked)).outcome).toMatchObject({ definite: true, accepted: true });
        return [asked.does, asked.next, await stops()];
      };
      // 1 bought, 0.6 sold: 0.4 is open, and the old stop still says 1.
      await closePart('0.6');
      expect(await step()).toEqual([
        'place',
        'call_again',
        [
          ['2900', '1'],
          ['2950', '0.4'],
        ],
      ]);
      // 0.1 more goes before the old one is off, so 0.3 is open: the new one is made anew for that, behind the old one.
      await closePart('0.1');
      expect(await step()).toEqual(['cancel', 'call_again', [['2900', '1']]]);
      expect(await step()).toEqual([
        'place',
        'call_again',
        [
          ['2900', '1'],
          ['2950', '0.3'],
        ],
      ]);
      expect(await step()).toEqual(['cancel', 'done', [['2950', '0.3']]]);
    } finally {
      sim.declareMovesTriggersInPlace(true);
      await flat();
    }
  });

  // Catches: the old stop of a part still counted as cover once the new one rests, so it can never come off and two stops wait; or a
  // guard that lets a stop go whose new one isn't there.
  it.each([
    ['a long', 'long', '2', '0', ['2900', '2950', '2925']],
    ['a short', 'short', '2', '0', ['3100', '3050', '3075']],
    ['a long that grew since', 'long', '1', '1', ['2900', '2950', '2925']],
    ['a short that grew since', 'short', '1', '1', ['3100', '3050', '3075']],
  ] as const)('a stop for a part of %s moves with its own size, and only the new one rests', async (_name, side, open, more, prices) => {
    sim.declareMovesTriggersInPlace(false);
    door = doorOn(() => connectVenue());
    build();
    const account = await door.account(owner);
    const grow = side === 'long' ? long : short;
    const signer = { role: 'owner', address: owner } as const;
    const stops = async () =>
      (await sim.openOrders(account)).value
        .filter((o) => o.symbol === ETH && o.trigger?.role === 'stop_loss' && o.trigger.state === 'waiting')
        .map((o) => [formatAmount(o.trigger!.price), formatAmount(o.remaining)]);
    const idAt = async (price: string) =>
      (await sim.openOrders(account)).value.find((o) => o.trigger?.price === a(price) && o.trigger.state === 'waiting')!
        .venueClientOrderId!;
    const [first, second, third] = prices;
    const size = '1';
    try {
      await flat();
      await grow(open);
      const made = await p.create(
        person,
        base({ kind: 'stop_loss', side: side === 'long' ? 'sell' : 'buy', quantity: size, triggerPrice: first }),
        REGION,
      );
      if (made.restsOn !== 'venue') throw new Error('expected the venue');
      expect((await send(made)).outcome).toMatchObject({ accepted: true });
      if (more !== '0') await grow(more);
      const move = async (venueClientOrderId: string, triggerPrice: string) => {
        const asked = await p.move(person, { owner, symbol: ETH, venueClientOrderId, triggerPrice });
        expect((await send(asked)).outcome).toMatchObject({ definite: true, accepted: true });
        return [asked.does, asked.next, await stops()];
      };
      const old = await idAt(first);
      const both = [
        [first, size],
        [second, size],
      ];
      expect(await move(old, second)).toEqual(['place', 'call_again', both]);

      // Without the name of the one that took its place, or with a wrong one, the old one stays as before.
      const cancel = { kind: 'cancel_order', symbol: ETH, clientOrderKey: made.actionKey } as const;
      for (const replacedBy of [undefined, old, '0xnothing']) {
        await expect(door.prepare(person, { owner, signer, intent: cancel, replacedBy })).rejects.toMatchObject({
          code: 'trade.venue_stop_left_open',
        });
      }
      expect(await move(old, second)).toEqual(['cancel', 'done', [[second, size]]]);

      // The same again, left halfway and finished from the new one.
      const now = await idAt(second);
      await move(now, first);
      expect(await move(await idAt(first), third)).toEqual(['cancel', 'call_again', [[first, size]]]);
      const back = await idAt(first);
      expect(await move(back, third)).toEqual([
        'place',
        'call_again',
        [
          [first, size],
          [third, size],
        ],
      ]);
      expect(await move(back, third)).toEqual(['cancel', 'done', [[third, size]]]);
    } finally {
      sim.declareMovesTriggersInPlace(true);
      await flat();
    }
  });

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
      const back = await p.move(person, { owner, symbol: ETH, venueClientOrderId: slId, triggerPrice: '2900' });
      const sent = await send(back);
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
    // The refusal uses the approval up at Hyperliquid, so each one is sent once and the next one is a new one.
    let pending = 1;
    const sends: string[] = [];
    const held = new UserVenueDoor({
      connect: async () => {
        const inner = await connectVenue();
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
                  asOf: new Date(testNowMs),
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
      now: () => new Date(testNowMs),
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
      now: () => new Date(testNowMs),
    });
    const sendHeld = async (x: { actionKey: string; prepared: PreparedVenueAction }) =>
      held.submit(person, x.actionKey, await signed(x.prepared));
    const first = await q.prepareAgent(person, owner);
    expect((await sendHeld(first)).outcome).toMatchObject({ definite: true, accepted: false, refusal: { code: 'agent_removal_pending' } });
    expect(sends).toHaveLength(1);
    expect(await q.agent(person, owner)).toMatchObject({ approved: false });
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
    const second = await q.prepareAgent(person, owner);
    expect(second.actionKey).not.toBe(first.actionKey);
    expect(second.reused).toBe(false);
    expect(second.prepared.digest).not.toBe(first.prepared.digest);
    const answered = await sendHeld(second);
    expect(answered).toMatchObject({ replayed: false, outcome: { definite: true, accepted: true } });
    expect(sends).toHaveLength(2);
    expect(sends[1]).toBe(second.prepared.digest);
    expect(await q.agent(person, owner)).toMatchObject({ approved: true });
    const third = await q.prepareAgent(person, owner);
    expect(third).toMatchObject({ actionKey: second.actionKey, reused: true, signed: true });
    expect(await sendHeld(third)).toMatchObject({ replayed: true, outcome: { accepted: true } });
    expect(sends).toHaveLength(2);
    expect(await sendHeld(first)).toMatchObject({ replayed: true, outcome: { accepted: false } });
    expect(sends).toHaveLength(2);
  });

  describe('#12956: a fired stop whose first send got no answer', () => {
    let plan: ('lose' | 'land_then_lose' | 'down')[] = [];
    let sent: PreparedVenueAction[] = [];
    let lanes: (string | null)[] = [];
    const isClose = (prepared: PreparedVenueAction) =>
      prepared.intent.kind === 'place_order' && prepared.intent.clientOrderKey.startsWith('protection:fire:');

    async function lossy(): Promise<UserVenue> {
      const inner = await connectVenue();
      return new Proxy(inner, {
        get(target, prop) {
          const v = Reflect.get(target, prop, target) as unknown;
          if (prop !== 'submit') return typeof v === 'function' ? (v as (...args: unknown[]) => unknown).bind(target) : v;
          return async (prepared: PreparedVenueAction, signature: Parameters<HttpUserVenue['submit']>[1]) => {
            if (!isClose(prepared) || prepared.intent.kind !== 'place_order') return target.submit(prepared, signature);
            sent.push(prepared);
            lanes.push(requestLane());
            const step = plan.shift();
            if (step === 'lose') return { definite: false as const, reason: 'timeout' as const };
            if (step === 'down')
              throw new VenueRefusalError({ venueId: target.venue.id, code: 'venue_down', detail: 'TEST: the venue could not be asked' });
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
                asOf: new Date(testNowMs),
              };
            return target.submit(prepared, signature);
          };
        },
      });
    }

    beforeEach(() => {
      plan = [];
      sent = [];
      lanes = [];
      door = doorOn(lossy);
      build('intafaced unit TEST protection seed #12956');
    });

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

    // Catches: a triggered stop written off as failed because the venue could not be asked for a moment, so the position stays open with no stop; "venue_down" and a real refusal are one error class, so types pass.
    it('a closing order that could not be sent, because the venue could not be asked, leaves the stop firing, and the next pass closes the position once', async () => {
      plan = ['down'];
      const stop = await crossedStop();
      expect(sent).toHaveLength(1);
      expect(await store.get(USER, stop.id)).toMatchObject({ status: 'firing' });
      expect((await p.list(person, owner)).find((v) => v.id === stop.id)).toMatchObject({
        status: 'triggered',
        failure: expect.stringMatching(/could not send the closing order .* it tries again on every pass$/),
      });
      expect(await position()).toMatchObject({ size: a('1') });
      await p.tick();
      await p.tick();
      expect(sent).toHaveLength(2);
      expect(lanes).toEqual(['exit', 'exit']);
      expect(sent[1]!.digest).toBe(sent[0]!.digest);
      expect(await store.get(USER, stop.id)).toMatchObject({ status: 'fired', failure: null });
      expect(await position()).toBeUndefined();
      expect(await ourFills()).toHaveLength(1);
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

    describe('when the exchange says no while the mark is still within the worst price', () => {
      let no: 'venue_rejected' | 'market_delisted' | null = null;
      let after: number | undefined;
      let spy: { mockRestore: () => void } | null = null;
      beforeEach(() => {
        no = 'venue_rejected';
        after = undefined;
        const submit = HttpUserVenue.prototype.submit;
        spy = vi.spyOn(HttpUserVenue.prototype, 'submit').mockImplementation(async function (this: HttpUserVenue, ...args) {
          if (no === null || !isClose(args[0])) return submit.apply(this, args);
          const refusal = { venueId: 'test', code: no, detail: 'TEST: no', ...(after ? { retryAfterSeconds: after } : {}) };
          return { definite: true, accepted: false, refusal, asOf: new Date(testNowMs) };
        });
      });
      afterEach(() => spy?.mockRestore());
      const look = async (ms = 1_000) => {
        tickClock(ms);
        await p.tick();
      };
      const names = () => new Set(sent.map((x) => x.venueClientOrderId)).size;
      const row = (stop: { id: string }) => store.get(USER, stop.id);

      // Catches: one busy moment at the exchange that leaves the trade open without its stop for good.
      it('sends again a moment later under a name of its own, also after a restart, and closes once', async () => {
        const stop = await crossedStop();
        expect(sent).toHaveLength(1);
        expect(await row(stop)).toMatchObject({ status: 'firing', failure: expect.stringContaining('TEST: no') });
        await p.tick();
        expect(sent).toHaveLength(1);
        no = null;
        p = new VenueProtections(Reflect.get(p, 'deps') as ConstructorParameters<typeof VenueProtections>[0]);
        await look();
        await look();
        expect([sent.length, names()]).toEqual([2, 2]);
        expect(await row(stop)).toMatchObject({ status: 'fired', failure: null });
        expect(await position()).toBeUndefined();
        expect(await ourFills()).toHaveLength(1);
        expect(told).toEqual([]);
      });

      it('asks ever less often, says once what stands without the stop, and ends with the reason after two hours', async () => {
        const stop = await crossedStop();
        busDown = true;
        for (let i = 0; i < 6; i += 1) await look();
        busDown = false;
        for (let i = 0; i < 60; i += 1) await look();
        expect(told).toEqual(['open: 1 of ETH-PERP without its stop at 2900']);
        expect(sent.length).toBeLessThanOrEqual(8);
        for (let i = 0; i < 130; i += 1) await look(60_000);
        expect(sent.length).toBeLessThan(40);
        expect(names()).toBe(sent.length);
        expect(await row(stop)).toMatchObject({ status: 'failed', failure: 'TEST: no', unprotected: a('1') });
        expect(told).toEqual(['open: 1 of ETH-PERP without its stop at 2900', 'ended: 1 of ETH-PERP without its stop at 2900']);
        const all = sent.length;
        no = null;
        await look();
        expect(sent).toHaveLength(all);
      });

      it('waits as long as the exchange asks for', async () => {
        after = 30;
        await crossedStop();
        for (let i = 0; i < 29; i += 1) await look();
        expect(sent).toHaveLength(1);
        await look();
        expect(sent).toHaveLength(2);
      });

      it('a lasting no ends it at once, and the person is told', async () => {
        no = 'market_delisted';
        const stop = await crossedStop();
        expect(await row(stop)).toMatchObject({ status: 'failed', failure: 'TEST: no' });
        expect(told).toEqual(['ended: 1 of ETH-PERP without its stop at 2900']);
        no = null;
        await look();
        expect(sent).toHaveLength(1);
      });

      it('sends nothing more once the person called it back, or closed the trade themselves', async () => {
        const stop = await crossedStop();
        expect(await p.cancel(person, stop.id)).toMatchObject({ status: 'cancelled' });
        no = null;
        await look(60_000);
        expect(sent).toHaveLength(1);
        expect(await position()).toMatchObject({ size: a('1') });

        no = 'venue_rejected';
        sim.setMark(ETH, a('3000'));
        sim.setIndex(ETH, a('3000'));
        const next = await crossedStop();
        const before = sent.length;
        await flat();
        no = null;
        await look(60_000);
        expect(sent).toHaveLength(before);
        expect(await row(next)).toMatchObject({ status: 'cancelled', cancelReason: 'position_closed' });
      });

      it('tells whoever heard that we go on that it ended, when a freeze takes the permission away', async () => {
        handOverMs = 50;
        build('intafaced unit TEST protection seed #12956');
        await crossedStop();
        for (let i = 0; i < 6; i += 1) await look();
        expect(told).toEqual(['open: 1 of ETH-PERP without its stop at 2900']);
        freeze.frozenUsers.add(USER);
        await p.applySelfFreeze(USER);
        expect(told).toEqual(['open: 1 of ETH-PERP without its stop at 2900', 'ended: 1 of ETH-PERP without its stop at 2900']);
      });

      it('can’t be called back in a frozen account, nor while an order of it may still close the trade', async () => {
        const stop = await crossedStop();
        freeze.frozenUsers.add(USER);
        expect((await refused(p.cancel(person, stop.id))).code).toBe('trade.account_frozen_self');
        freeze.frozenUsers.clear();
        plan = ['lose'];
        await look();
        expect(sent).toHaveLength(2);
        expect((await refused(p.cancel(person, stop.id))).code).toBe('trade.protection_final');
        expect(await row(stop)).toMatchObject({ status: 'firing' });
      });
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

  let noFeeRates = false;
  async function likeHyperliquid(): Promise<UserVenue> {
    const venue = await connectVenue();
    return new Proxy(venue, {
      get(target, key) {
        if (key === 'markets')
          return async (account: Parameters<UserVenue['markets']>[0]) => {
            if (noFeeRates && account !== null)
              throw new VenueRefusalError({
                venueId: target.venue.id,
                code: 'venue_down',
                detail: 'TEST: the fee rates could not be asked for',
              });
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

  let watched: ReturnType<typeof watchedVenue>;
  function onVenueLikeHyperliquid(keySeed?: string) {
    watched = watchedVenue(likeHyperliquid);
    door = doorOn(watched.connect);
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

  it("a stop is set and moved while the exchange doesn't say what this account pays in fees (project-state#6197)", async () => {
    onVenueLikeHyperliquid();
    await flat();
    await long('0.5');
    noFeeRates = true;
    try {
      const made = await p.create(person, base({ kind: 'stop_loss', triggerPrice: '2850', quantity: '0.5' }), REGION);
      if (made.restsOn !== 'venue') throw new Error('the stop rests on the venue');
      expect((await send(made)).outcome).toMatchObject({ accepted: true });
      const [stop] = (await sim.openOrders(await door.account(owner))).value.filter((o) => o.trigger?.role === 'stop_loss');
      const up = { owner, symbol: ETH, venueClientOrderId: stop!.venueClientOrderId!, triggerPrice: '2900' };
      expect((await send(await p.move(person, up))).outcome).toMatchObject({ accepted: true });
    } finally {
      noFeeRates = false;
    }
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

  describe('an entry that still rests, on a venue that links no exits to it', () => {
    const other = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade protections seller'))).address.toLowerCase();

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
      onVenueLikeHyperliquid(id('intafaced unit TEST entry exits seed'));
      await flat();
      const account = { ...(await door.account(owner)), owner: other };
      sim.deposit(account, 'USDC', a('100000'), `chain:protections:${id('d')}`);
      sim.testApplyUnsigned(
        account,
        { role: 'owner', address: other },
        { kind: 'update_leverage', symbol: ETH, leverageBps: 50_000, marginMode: 'isolated' },
      );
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

    // Catches: an exit kept and watched for an account whose wallet somebody else holds.
    it('is kept only for a wallet that is theirs', async () => {
      const no = new UserVenueDoorError('TEST: not connected', 'trade.wallet_connection_none', 403);
      const asked = vi.spyOn(door, 'assertOwnerConnected').mockRejectedValue(no);
      await expect(restWithExits()).rejects.toBe(no);
      expect(asked.mock.calls[0]?.slice(0, 2)).toEqual([person, owner]);
      expect(exitStore.rows.size).toBe(0);
    });

    it('sets both on the 0.5 that fills with no page open, then on the 0.3 that fills after, and never twice', async () => {
      await restWithExits();
      await approve();
      await pass();
      expect(await armed()).toEqual([]);

      watched.asked.length = 0;
      await fill('0.5');
      await pass();
      expect(watched.asked.map((a) => `${a.step}: ${a.lane}`)).toEqual(['prepare: exit', 'submit: exit', 'prepare: exit', 'submit: exit']);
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
      door = doorOn(() => connectVenue());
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

    describe('#16490: the mark is already past the stop or target when the entry fills', () => {
      type Step = 'land_then_lose' | 'refuse' | 'refuse_for_good' | 'half';
      let plan: Step[] = [];
      let closes: { amount: string; reduceOnly: boolean }[] = [];
      const size = async () =>
        formatAmount((await (await door.venue()).positions(await door.account(owner))).value.find((x) => x.symbol === ETH)?.size ?? a('0'));

      beforeEach(() => {
        plan = [];
        closes = [];
        const inner = door;
        const connect = async () => {
          const venue = await inner.venue();
          return new Proxy(venue, {
            get(target, prop) {
              const v = Reflect.get(target, prop, target) as unknown;
              if (prop !== 'submit') return typeof v === 'function' ? (v as (...args: unknown[]) => unknown).bind(target) : v;
              return async (prepared: PreparedVenueAction, signature: Parameters<UserVenue['submit']>[1]) => {
                const { intent } = prepared;
                if (intent.kind !== 'place_order' || !intent.clientOrderKey.startsWith('protection:') || intent.trigger)
                  return target.submit(prepared, signature);
                closes.push({ amount: formatAmount(intent.amount), reduceOnly: intent.reduceOnly });
                const step = plan.shift();
                if (step === 'refuse' || step === 'refuse_for_good')
                  return {
                    definite: true as const,
                    accepted: false as const,
                    refusal: {
                      venueId: target.venue.id,
                      code: step === 'refuse' ? ('venue_rejected' as const) : ('market_delisted' as const),
                      detail: 'TEST: no match',
                    },
                    asOf: new Date(testNowMs),
                  };
                if (step === 'half') {
                  const half = intent.amount / 2n;
                  sim.testApplyUnsigned(
                    prepared.account,
                    { role: 'owner', address: owner },
                    { ...intent, amount: half, clientOrderKey: `order:${owner}:${id('half')}` },
                  );
                  const order = {
                    venueOrderId: 'half',
                    venueClientOrderId: prepared.venueClientOrderId,
                    symbol: intent.symbol,
                    side: intent.side,
                    type: intent.type,
                    timeInForce: intent.timeInForce,
                    price: intent.price,
                    amount: intent.amount,
                    filled: half,
                    remaining: intent.amount - half,
                    averagePrice: intent.price,
                    status: 'canceled' as const,
                    locked: a('0'),
                    lockedAsset: 'USDC',
                    reduceOnly: true,
                  };
                  return { definite: true as const, accepted: true as const, venueRef: 'half', order, asOf: new Date(testNowMs) };
                }
                const answer = await target.submit(prepared, signature);
                return step === 'land_then_lose' ? { definite: false as const, reason: 'connection_lost' as const } : answer;
              };
            },
          });
        };
        door = doorOn(connect);
        build(id('intafaced unit TEST passed exits seed'));
      });

      it('closes the part that filled once, reduce-only', async () => {
        await restWithExits();
        await approve();
        await fill('0.5');
        sim.setMark(ETH, a('2840'));
        for (let i = 0; i < 3; i += 1) await pass();
        expect(closes).toEqual([{ amount: '0.5', reduceOnly: true }]);
        expect(await size()).toBe('0');
        expect([...exitStore.rows.values()].map((r) => [r.kind, r.status])).toEqual([
          ['stop_loss', 'set'],
          ['take_profit', 'cancelled'],
        ]);
        expect(told).toEqual([]);
      });

      it('takes the better price when the target has passed, and leaves what the person already held alone', async () => {
        await restWithExits();
        await long('0.4');
        await approve();
        await fill('0.8');
        sim.setMark(ETH, a('3300'));
        for (let i = 0; i < 3; i += 1) await pass();
        expect(closes).toEqual([{ amount: '0.8', reduceOnly: true }]);
        expect(await size()).toBe('0.4');
        expect(await armed()).toEqual([]);
        expect(told).toEqual([]);
      });

      it('a close whose answer was lost is not sent as a second order', async () => {
        await restWithExits();
        await long('0.4');
        await approve();
        await fill('0.5');
        sim.setMark(ETH, a('2840'));
        plan = ['land_then_lose'];
        for (let i = 0; i < 3; i += 1) await pass();
        expect(await size()).toBe('0.4');
        expect(
          (await door.storedByPrefix(person, `protection:${owner}:stop_loss:`)).filter((x) => x.businessKey.includes(':1:')),
        ).toHaveLength(1);
        expect((await door.storedByPrefix(person, `protection:${owner}:stop_loss:`)).some((x) => x.businessKey.includes(':2:'))).toBe(
          false,
        );
      });

      it('a close the book only half fills closes the rest, and nothing beyond it', async () => {
        await restWithExits();
        await long('0.4');
        await approve();
        await fill('0.5');
        sim.setMark(ETH, a('2840'));
        plan = ['half'];
        for (let i = 0; i < 4; i += 1) await pass();
        expect(closes.map((c) => c.amount)).toEqual(['0.5', '0.25']);
        expect(await size()).toBe('0.4');
        expect(await armed()).toEqual([]);
      });

      it('a close refused for now goes out again a moment later, and nobody is told of it', async () => {
        await restWithExits();
        await approve();
        await fill('0.5');
        sim.setMark(ETH, a('2840'));
        plan = ['refuse'];
        await pass();
        expect(closes).toHaveLength(1);
        await pass();
        expect(closes.map((c) => c.amount)).toEqual(['0.5', '0.5']);
        expect(await size()).toBe('0');
        expect(told).toEqual([]);
      });

      it('a close refused for good is said on the desk and told once, also when the bus was down', async () => {
        await restWithExits();
        await approve();
        await fill('0.5');
        sim.setMark(ETH, a('2840'));
        plan = ['refuse_for_good'];
        busDown = true;
        await pass();
        expect((await exits.list(person, owner)).exits.find((e) => e.kind === 'stop_loss')).toMatchObject({
          status: 'failed',
          unprotected: '0.5',
          failure: 'the mark price had already passed 2850, and the order to close 0.5 did not go through (TEST: no match)',
        });
        expect(told).toEqual([]);
        busDown = false;
        await pass();
        await pass();
        expect(told).toEqual(['stop_loss 2850: 0.5 of ETH-PERP']);
        expect(closes).toHaveLength(1);
      });

      it('a close refused because the price ran on is sent again at the new price', async () => {
        await restWithExits();
        await approve();
        await fill('0.5');
        sim.setMark(ETH, a('2840'));
        plan = ['refuse'];
        const submit = door.submit.bind(door);
        const spy = vi.spyOn(door, 'submit').mockImplementation(async (...args) => {
          const answer = await submit(...args);
          if (closes.length === 1) sim.setMark(ETH, a('2400'));
          return answer;
        });
        await pass();
        spy.mockRestore();
        expect(closes.map((c) => c.amount)).toEqual(['0.5', '0.5']);
        expect(await size()).toBe('0');
        expect(told).toEqual([]);
      });
    });

    describe('when the exchange says no to the stop of a part that filled', () => {
      let asked: string[] = [];
      let no: 'venue_rejected' | 'market_delisted' | 'lost' | null = null;
      let spy: { mockRestore: () => void } | null = null;
      beforeEach(() => {
        asked = [];
        no = 'venue_rejected';
        const submit = HttpUserVenue.prototype.submit;
        spy = vi.spyOn(HttpUserVenue.prototype, 'submit').mockImplementation(async function (this: HttpUserVenue, ...args) {
          const { intent } = args[0];
          if (intent.kind !== 'place_order' || !intent.clientOrderKey.includes(':stop_loss:')) return submit.apply(this, args);
          asked.push(intent.clientOrderKey.split(':stop_loss:')[1]!.split(':').slice(1).join(':'));
          if (no === 'lost') return { definite: false, reason: 'connection_lost' };
          if (no === null) return submit.apply(this, args);
          return {
            definite: true,
            accepted: false,
            refusal: { venueId: 'test', code: no, detail: 'TEST: no' },
            asOf: new Date(testNowMs),
          };
        });
      });
      afterEach(() => spy?.mockRestore());

      const look = async (ms = 5_000) => {
        tickClock(ms);
        await exits.tick();
      };
      const restart = () => {
        exits = new VenueEntryExits(Reflect.get(exits, 'deps') as ConstructorParameters<typeof VenueEntryExits>[0]);
      };
      const stopRow = () => [...exitStore.rows.values()].find((row) => row.kind === 'stop_loss');
      const stops = async () => (await armed()).filter(([kind]) => kind === 'stop_loss').map(([, , size]) => size);

      // Catches: one busy moment at the exchange that leaves what filled without its stop for good.
      it('sets it at the next look under a name of its own, also after a restart, and only once', async () => {
        await restWithExits();
        await approve();
        await fill('0.5');
        await look();
        expect(asked).toEqual(['1:0.5']);
        expect(stopRow()).toMatchObject({ status: 'waiting', unprotected: a('0.5') });
        no = null;
        restart();
        await look();
        await look();
        await look();
        expect(asked).toEqual(['1:0.5', '2:0.5']);
        expect(await stops()).toEqual(['0.5']);
        expect(stopRow()).toMatchObject({ status: 'waiting', unprotected: a('0') });
        expect(told).toEqual([]);
      });

      it('asks ever less often, says once what stands without its stop, and ends with the reason after two hours', async () => {
        await restWithExits();
        await approve();
        await fill('0.5');
        busDown = true;
        await look();
        await look();
        expect(told).toEqual([]);
        busDown = false;
        for (let i = 0; i < 12; i += 1) await look();
        expect(told).toEqual(['still trying: stop_loss 2850: 0.5 of ETH-PERP']);
        expect(asked.length).toBeLessThanOrEqual(8);
        for (let i = 0; i < 130; i += 1) await look(60_000);
        expect(asked.length).toBeLessThan(40);
        expect(new Set(asked).size).toBe(asked.length);
        expect(stopRow()).toMatchObject({ status: 'failed', unprotected: a('0.5'), failure: 'TEST: no' });
        expect(told).toEqual(['still trying: stop_loss 2850: 0.5 of ETH-PERP', 'stop_loss 2850: 0.5 of ETH-PERP']);
        const sent = asked.length;
        no = null;
        await look();
        expect(asked).toHaveLength(sent);
      });

      it('a lasting no ends it at once, and the person is told', async () => {
        await restWithExits();
        await approve();
        await fill('0.5');
        no = 'market_delisted';
        await look();
        expect(asked).toHaveLength(1);
        expect(stopRow()).toMatchObject({ status: 'failed', unprotected: a('0.5'), failure: 'TEST: no' });
        expect(told).toEqual(['stop_loss 2850: 0.5 of ETH-PERP']);
      });

      it('sends nothing more once the person closed the trade themselves', async () => {
        await restWithExits();
        await approve();
        await fill('0.5');
        await look();
        await flat();
        no = null;
        await look();
        await look();
        expect(asked).toEqual(['1:0.5']);
        expect((await sim.positions(await door.account(owner))).value.find((x) => x.symbol === ETH && x.size !== a('0'))).toBeUndefined();
      });

      it('sends nothing more after a freeze, and says what the freeze left without its stop', async () => {
        handOverMs = 50;
        build(id('intafaced unit TEST entry exits seed'));
        await restWithExits();
        await approve();
        await fill('0.5');
        await look();
        freeze.frozenUsers.add(USER);
        await p.applySelfFreeze(USER);
        const sent = asked.length;
        no = null;
        for (let i = 0; i < 4; i += 1) await look(15_000);
        expect(asked).toHaveLength(sent);
        expect(told).toEqual(['stop_loss 2850: 0.5 of ETH-PERP']);
      });

      it('an answer that got lost is asked for under the same name, and no other goes out before it is known', async () => {
        await restWithExits();
        await approve();
        await fill('0.5');
        await look();
        no = 'lost';
        await look();
        await look();
        await look();
        expect(new Set(asked)).toEqual(new Set(['1:0.5', '2:0.5']));
        no = null;
        await look();
        await look();
        expect(new Set(asked)).toEqual(new Set(['1:0.5', '2:0.5']));
        expect(await stops()).toEqual(['0.5']);
      });

      it('closes the part at once when the price passes the stop while it waits to ask again', async () => {
        await restWithExits();
        await approve();
        await fill('0.5');
        for (let i = 0; i < 6; i += 1) await look();
        const before = asked.length;
        sim.setMark(ETH, a('2840'));
        no = null;
        await look(1_000);
        await look();
        expect(asked).toHaveLength(before + 1);
        expect((await sim.positions(await door.account(owner))).value.find((x) => x.symbol === ETH && x.size !== a('0'))).toBeUndefined();
      });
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

    // Catches: a freeze while an entry is half filled leaves the filled part without its stop, or lets the rest fill without one.
    it('a freeze takes the entry back and leaves what had filled with its stop at the exchange', async () => {
      await restWithExits();
      await approve();
      await fill('0.5');
      freeze.frozenUsers.add(USER);
      await p.applySelfFreeze(USER);
      const account = await door.account(owner);
      const resting = (await sim.openOrders(account)).value.filter((o) => o.symbol === ETH);
      expect(resting.filter((o) => !o.reduceOnly)).toEqual([]);
      expect(resting.filter((o) => o.trigger?.role === 'stop_loss').map((o) => [o.side, o.remaining, o.trigger?.price])).toEqual([
        ['sell', a('0.5'), a('2850')],
      ]);
      expect(await p.agent(person, owner)).toMatchObject({ approved: false });
      await fill('0.5').catch(() => undefined);
      expect((await sim.positions(account)).value.find((x) => x.symbol === ETH)?.size).toBe(a('0.5'));
    });
  });

  describe('a freeze and the stops our engine holds', () => {
    const atExchange = async () =>
      (await sim.openOrders(await door.account(owner))).value
        .filter((o) => o.symbol === ETH && o.trigger)
        .map((o) => [o.side, o.remaining, o.trigger?.price, o.trigger?.source, o.reduceOnly]);
    const held = async () => (await sim.positions(await door.account(owner))).value.find((x) => x.symbol === ETH)?.size ?? a('0');
    const arm = async (over: Record<string, unknown>) => {
      const made = await p.create(person, base(over), REGION);
      if (made.restsOn !== 'engine') throw new Error('expected the engine');
      return made.protection.id;
    };
    const press = async () => {
      freeze.frozenUsers.add(USER);
      await p.applySelfFreeze(USER);
    };
    beforeEach(async () => {
      build(id('intafaced unit TEST freeze handover seed'));
      await flat();
      await long('1');
      await send(await p.prepareAgent(person, owner));
    });

    // Catches: a stop that could not be handed over ends without a word on why.
    it('says why, when the key had ended before the stop could go to the exchange', async () => {
      const stop = await arm({ kind: 'stop_market', triggerSource: 'index', triggerPrice: '2900' });
      const ended = vi.spyOn(ServerAgentKeys.prototype, 'signingKeyFor').mockResolvedValue(null);
      await press();
      ended.mockRestore();
      expect(await atExchange()).toEqual([]);
      expect(await store.get(USER, stop)).toMatchObject({
        status: 'cancelled',
        cancelReason: 'account_frozen',
        failure: 'it could not go to the exchange: your agent permission had ended already',
      });
    });

    it('hands a stop on the index to the exchange at the same price, once, and it closes there after the key has ended', async () => {
      const stop = await arm({ kind: 'stop_market', triggerSource: 'index', triggerPrice: '2900' });
      await press();
      expect(await atExchange()).toEqual([['sell', a('1'), a('2900'), 'mark', true]]);
      expect(await store.get(USER, stop)).toMatchObject({ status: 'cancelled', cancelReason: 'handed_to_exchange' });
      await p.applySelfFreeze(USER);
      expect(await atExchange()).toHaveLength(1);
      expect(await p.agent(person, owner)).toMatchObject({ approved: false });
      sim.setMark(ETH, a('2890'));
      sim.setIndex(ETH, a('2890'));
      await p.tick();
      expect(await held()).toBe(a('0'));
    });

    it('closes the trade when the price is already there, once', async () => {
      const stop = await arm({ kind: 'stop_market', triggerSource: 'index', triggerPrice: '2900' });
      sim.setMark(ETH, a('2895'));
      await press();
      expect(await held()).toBe(a('0'));
      expect(await atExchange()).toEqual([]);
      expect((await store.get(USER, stop))?.status).toBe('fired');
    });

    it('sends the same signed order again when the answer to it was lost, so that one stop stands there', async () => {
      await arm({ kind: 'stop_market', triggerSource: 'index', triggerPrice: '2900' });
      const real = door.submit.bind(door);
      const spy = vi.spyOn(door, 'submit').mockImplementationOnce(async (...args) => {
        await real(...args);
        throw new Error('TEST: the answer is lost');
      });
      await press();
      spy.mockRestore();
      expect(await atExchange()).toHaveLength(1);
    });

    it('ends the key after its time also when the exchange takes nothing, and the stop is told as gone', async () => {
      handOverMs = 900;
      build(id('intafaced unit TEST short handover seed'));
      await send(await p.prepareAgent(person, owner));
      const stop = await arm({ kind: 'stop_market', triggerSource: 'index', triggerPrice: '2900' });
      const spy = vi.spyOn(door, 'submit').mockRejectedValue(new Error('TEST: the exchange is away'));
      await press();
      spy.mockRestore();
      expect(await atExchange()).toEqual([]);
      expect(await store.get(USER, stop)).toMatchObject({ status: 'cancelled', cancelReason: 'account_frozen' });
      expect(await p.agent(person, owner)).toMatchObject({ approved: false });
      expect(await held()).toBe(a('1'));
    });
  });

  it('caches final fired and failed engine views without re-querying, never caches null or non-final orders, and isolates users', async () => {
    build('intafaced unit TEST protection seed final-view-cache');
    await flat();
    await long('1');
    await send(await p.prepareAgent(person, owner)).catch(() => undefined);

    const firedStop = await p.create(person, base({ kind: 'stop_market', triggerSource: 'index', triggerPrice: '2900' }), REGION);
    if (firedStop.restsOn !== 'engine') throw new Error('expected engine protection');
    sim.setIndex(ETH, a('2890'));
    await p.tick();
    expect((await store.get(USER, firedStop.protection.id))?.status).toBe('fired');

    const venueId = (await door.venue()).venue.id;
    const at = new Date(testNowMs);
    const addFailedRow = async (clientKey: string) =>
      store.createOnce({
        id: `failed-${clientKey}`,
        userId: USER,
        venueId,
        owner,
        clientKey,
        symbol: ETH,
        kind: 'stop_market',
        side: 'sell',
        quantity: a('0.5'),
        triggerSource: 'index',
        triggerPrice: a('2800'),
        trailingDistance: null,
        bestPrice: null,
        agentAddress: owner,
        region: REGION,
        status: 'failed',
        failure: 'TEST: did not fill',
        cancelReason: null,
        firedAt: at,
        createdAt: at,
      });

    const failedFinal = await addFailedRow(id('failed-final'));
    const failedNoOrder = await addFailedRow(id('failed-no-order'));
    const failedNonFinal = await addFailedRow(id('failed-open'));

    const origOrderByKey = door.orderByKey.bind(door);
    const makeVenueOrder = (status: 'canceled' | 'open', keySuffix: string) => ({
      venueOrderId: `v-${keySuffix}`,
      venueClientOrderId: venueClientOrderId(venueId, `protection:fire:${owner}:${keySuffix}`),
      symbol: ETH,
      side: 'sell' as const,
      type: 'market' as const,
      timeInForce: 'IOC' as const,
      price: a('2500'),
      amount: a('0.5'),
      filled: a('0'),
      remaining: status === 'open' ? a('0.5') : a('0'),
      averagePrice: null,
      locked: a('0'),
      lockedAsset: 'USDC',
      reduceOnly: true,
      status,
    });

    const orderByKeySpy = vi.spyOn(door, 'orderByKey').mockImplementation(async (who, key) => {
      if (key === `protection:fire:${owner}:${failedFinal.clientKey}`) {
        return {
          actionKey: key,
          clientOrderKey: key,
          venueClientOrderId: venueClientOrderId(venueId, key),
          placedAt: at,
          origin: null,
          state: 'accepted',
          order: makeVenueOrder('canceled', failedFinal.clientKey),
          asOf: at,
        };
      }
      if (key === `protection:fire:${owner}:${failedNonFinal.clientKey}`) {
        return {
          actionKey: key,
          clientOrderKey: key,
          venueClientOrderId: venueClientOrderId(venueId, key),
          placedAt: at,
          origin: null,
          state: 'accepted',
          order: makeVenueOrder('open', failedNonFinal.clientKey),
          asOf: at,
        };
      }
      return origOrderByKey(who, key);
    });
    const storedSpy = vi.spyOn(door, 'stored');
    const storedPrefixSpy = vi.spyOn(door, 'storedByPrefix');

    const first = await p.list(person, owner);
    const firstFired = first.find((v) => v.id === firedStop.protection.id);
    const firstFailedFinal = first.find((v) => v.id === failedFinal.id);
    const firstFailedNoOrder = first.find((v) => v.id === failedNoOrder.id);
    const firstFailedNonFinal = first.find((v) => v.id === failedNonFinal.id);
    expect(firstFired).toMatchObject({ status: 'filled', venueOrderId: expect.any(String) });
    expect(firstFailedFinal).toMatchObject({ status: 'failed', venueOrderId: `v-${failedFinal.clientKey}` });
    expect(firstFailedNoOrder).toMatchObject({ status: 'failed', venueOrderId: null });
    expect(firstFailedNonFinal).toMatchObject({ status: 'failed', venueOrderId: `v-${failedNonFinal.clientKey}` });

    orderByKeySpy.mockClear();
    storedSpy.mockClear();
    storedPrefixSpy.mockClear();

    const second = await p.list(person, owner);
    expect(second.find((v) => v.id === firedStop.protection.id)).toEqual(firstFired);
    expect(second.find((v) => v.id === failedFinal.id)).toEqual(firstFailedFinal);
    expect(second.find((v) => v.id === failedNoOrder.id)).toEqual(firstFailedNoOrder);
    expect(second.find((v) => v.id === failedNonFinal.id)).toEqual(firstFailedNonFinal);

    const queriedKeys = orderByKeySpy.mock.calls.map(([, key]) => key);
    const storedKeys = storedSpy.mock.calls.map(([, key]) => key);
    expect(queriedKeys).not.toContain(`protection:fire:${owner}:${firedStop.protection.clientOrderId}`);
    expect(queriedKeys).not.toContain(`protection:fire:${owner}:${failedFinal.clientKey}`);
    expect(storedKeys).not.toContain(`protection:fire:${owner}:${firedStop.protection.clientOrderId}`);
    expect(storedKeys).not.toContain(`protection:fire:${owner}:${failedFinal.clientKey}`);
    expect(queriedKeys).toContain(`protection:fire:${owner}:${failedNoOrder.clientKey}`);
    expect(queriedKeys).toContain(`protection:fire:${owner}:${failedNonFinal.clientKey}`);

    const otherPerson = { ...person, sub: '22222222-2222-4222-8222-22222222d303', userId: '22222222-2222-4222-8222-22222222d303' };
    const otherList = await p.list(otherPerson, owner);
    expect(otherList.some((v) => v.id === firedStop.protection.id || v.id === failedFinal.id)).toBe(false);

    orderByKeySpy.mockRestore();
    storedSpy.mockRestore();
    storedPrefixSpy.mockRestore();
  });

  it('venue stops still appear in list() when listSignedTriggerOrders and listSignedPlaceOrders strip typedData', async () => {
    await flat();
    await long('1');
    const stop = await p.create(person, base({ kind: 'stop_loss', triggerPrice: '2900' }), REGION);
    if (stop.restsOn !== 'venue') throw new Error('expected venue stop');
    await send(stop);

    const account = await door.account(owner);
    const triggers = await door.sessionDeps.store.listSignedTriggerOrders(USER, account, 50);
    const matching = triggers.find((row) => row.businessKey === stop.actionKey);
    expect(matching).toBeDefined();
    expect(matching?.prepared.typedData).toBeUndefined();
    expect(matching?.signature).not.toBeNull();

    const listed = await p.list(person, owner);
    expect(listed.find((v) => v.actionKey === stop.actionKey)).toMatchObject({
      restsOn: 'venue',
      kind: 'stop_loss',
      status: 'armed',
    });
  });
});

describe('engine protections against the real practice exchange (project-state#5683)', { timeout: 60_000 }, () => {
  const ETH_COINS: readonly ListedCoin[] = [
    { coin: 'ETH', dex: null, szDecimals: 4, maxLeverage: 20, onlyIsolated: false, marginTiers: [{ from: '0', maxLeverage: 20 }] },
  ];

  async function setupPractice() {
    let clockMs = TEST_NOW_MS;
    const dir = mkdtempSync(join(PRACTICE_FILES, 'protections-practice-'));
    const dbPath = join(dir, 'practice.sqlite');
    let practiceStore = new PracticeStore(dbPath);
    const openPractice = () =>
      new PracticeVenue({
        id: 'practice',
        displayName: 'Practice',
        appEnv: 'test',
        chainId: 421_614,
        deposit: null,
        clock: () => new Date(clockMs),
        store: practiceStore,
        markets: ETH_COINS,
        start: a('100000'),
        addresses: null,
        history: {
          candles: async () => [],
          candlesSoFar: async ({ endMs }) => ({ rows: [], wholeToMs: endMs }),
          fundingHistory: async () => [],
          wideBook: async ({ coin }) => ({ coin, timeMs: clockMs, bids: [], asks: [] }),
        },
      });
    let practice = openPractice();
    const setMarket = (bid: string, ask: string, mark: string, oracle = mark) => {
      practice.onBook({
        coin: 'ETH',
        timeMs: clockMs,
        bids: [{ px: bid, sz: '500' }],
        asks: [{ px: ask, sz: '500' }],
      });
      practice.onPrices({
        coin: 'ETH',
        mark,
        oracle,
        dayOpen: mark,
        funding: null,
        openInterest: null,
        dayBaseVolume: null,
        dayVolume: null,
      });
    };
    setMarket('2999', '3000', '3000', '3000');

    let submitInterceptor:
      ((prepared: PreparedVenueAction, next: () => ReturnType<PracticeVenue['submit']>) => ReturnType<PracticeVenue['submit']>) | null =
      null;
    let onMarkets: (() => void) | null = null;
    let nameless: Partial<UserVenue> | null = null;
    const wrappedVenue = new Proxy({} as PracticeVenue, {
      get(_unused, prop, receiver) {
        const own = nameless?.[prop as keyof UserVenue];
        if (own !== undefined) return own;
        if (prop === 'submit') {
          return async (prepared: PreparedVenueAction, sig: Parameters<PracticeVenue['submit']>[1]) => {
            const run = () => practice.submit(prepared, sig);
            return submitInterceptor ? submitInterceptor(prepared, run) : run();
          };
        }
        if (prop === 'markets') {
          return async (...args: Parameters<PracticeVenue['markets']>) => {
            const res = await practice.markets(...args);
            onMarkets?.();
            return res;
          };
        }
        const value = Reflect.get(practice, prop, receiver) as unknown;
        return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(practice) : value;
      },
    });

    const listings = new MemoryVenueListingStore();
    await listings.appendListing({
      venueId: 'practice',
      symbol: ETH,
      version: 1,
      change: 'listing',
      opensAt: new Date('2026-01-01T00:00:00.000Z'),
      delistsAt: null,
      routing: 'show',
      approvalId: `test-stack-listing:practice:${ETH}`,
      proposerId: 'TEST fixture',
      approverId: 'TEST fixture approval',
      executorId: 'TEST fixture',
      reason: 'TEST fixture listing',
      recordedAt: new Date('2026-01-01T00:00:00.000Z'),
    });
    const door = new UserVenueDoor({
      connect: async () => wrappedVenue,
      appEnv: 'test',
      store: new InMemoryPreparedActionStore(),
      stepUp: { check: async () => ({ ok: true }) } as never,
      builder: { address: BUILDER, feeBps: a('1') },
      listings: new StoreVenueRoutingGate(listings),
      slippageCapBps: 500,
      closeSlippageBps: CLOSE_BPS,
      ordersPageMax: 100,
      now: () => new Date(clockMs),
      recoverSigner,
    } as never);
    const store = new InMemoryEngineProtectionStore();
    const keys = new InMemoryServerAgentKeyStore();
    const keySeed = 'intafaced unit TEST protection practice seed';
    const freeze = new MemoryFreezeRead();
    const now = () => new Date(clockMs);
    const exits = new VenueEntryExits({
      door,
      store: new InMemoryEntryExitStore(),
      keys: new ServerAgentKeys({ store: keys, keySeed, now }),
      notices: { failed: async () => undefined },
      closeSlippageBps: CLOSE_BPS,
      liveTier: async () => 'basic',
      freeze,
      now,
    });
    const protections = new VenueProtections({
      door,
      store,
      entryExits: exits,
      keys,
      keySeed,
      closeSlippageBps: CLOSE_BPS,
      liveTier: async () => 'basic',
      freeze,
      now,
    });

    const sendOwner = async (prepared: { actionKey: string; prepared: PreparedVenueAction }) =>
      door.submit(person, prepared.actionKey, await signed(prepared.prepared));

    expect(
      (
        await sendOwner(
          await door.prepare(person, {
            owner,
            signer: { role: 'owner', address: owner },
            intent: { kind: 'approve_builder_fee', builder: BUILDER, maxFeeBps: a('1') },
            actionKey: `builder-fee:${owner}:practice`,
          }),
        )
      ).outcome,
    ).toMatchObject({ accepted: true });
    expect((await sendOwner(await protections.prepareAgent(person, owner))).outcome).toMatchObject({ accepted: true });
    expect(
      (
        await sendOwner(
          await door.prepare(person, {
            owner,
            signer: { role: 'owner', address: owner },
            intent: {
              kind: 'place_order',
              symbol: ETH,
              side: 'buy',
              type: 'market',
              amount: a('1'),
              price: a('3100'),
              timeInForce: 'IOC',
              reduceOnly: false,
              clientOrderKey: `order:${owner}:practice-open`,
              builderFee: null,
            },
          }),
        )
      ).outcome,
    ).toMatchObject({ accepted: true, order: { filled: a('1') } });

    const acct: UserVenueAccount = { venueId: 'practice', owner, subAccount: null };
    return {
      get practice() {
        return practice;
      },
      restartBeforeFeed() {
        practiceStore.close();
        practiceStore = new PracticeStore(dbPath);
        practice = openPractice();
      },
      close() {
        practiceStore.close();
        rmSync(dir, { recursive: true, force: true });
      },
      door,
      store,
      protections,
      acct,
      setMarket,
      sendOwner,
      advance: (ms: number) => {
        clockMs += ms;
      },
      setSubmitInterceptor: (fn: typeof submitInterceptor) => {
        submitInterceptor = fn;
      },
      setOnMarkets: (fn: typeof onMarkets) => {
        onMarkets = fn;
      },
      /** As Hyperliquid has it: a stop that follows the price takes no name of ours, and only its number there finds it. */
      givesNoNames: () => {
        const hidden = <T extends UserVenueOrder | null>(o: T): T => (o?.trigger?.trail ? { ...o, venueClientOrderId: null } : o);
        const placed = async () => (await practice.orderHistory(acct)).value;
        nameless = {
          venue: { ...practice.venue, trailsStopsUnnamed: true },
          openOrders: async (account) => {
            const read = await practice.openOrders(account);
            return { ...read, value: read.value.map(hidden) };
          },
          submit: async (prepared, sig) => {
            const run = async () => {
              const said = await practice.submit(prepared, sig);
              return said.definite && said.accepted ? { ...said, order: hidden(said.order) } : said;
            };
            return submitInterceptor ? submitInterceptor(prepared, run) : run();
          },
          orderByClientId: async (account, id) => {
            if (id.startsWith('0x')) {
              const read = await practice.orderByClientId(account, id);
              return read.value?.trigger?.trail ? { ...read, value: null } : read;
            }
            const row = (await placed()).find(({ order }) => order.venueOrderId === id);
            return { ...(await practice.openOrders(acct)), value: hidden(row?.order ?? null) };
          },
          trailingStopPlaced: async (_account, stop, { since, until }) => {
            const row = (await placed()).find(
              ({ order, placedAt }) =>
                order.trigger?.trail?.by === stop.trail.by &&
                order.trigger.trail.retracement === stop.trail.retracement &&
                order.side === stop.side &&
                order.amount === stop.amount &&
                placedAt >= since &&
                placedAt <= until,
            );
            return { ...(await practice.openOrders(acct)), value: hidden(row?.order ?? null) };
          },
        };
      },
    };
  }

  describe('a trailing stop the exchange moves itself (project-state#6014)', () => {
    type Env = Awaited<ReturnType<typeof setupPractice>>;
    const asked = (clientOrderId: string, more: Record<string, unknown> = {}) => ({
      owner,
      symbol: ETH,
      kind: 'trailing_stop',
      side: 'sell',
      quantity: '1',
      trailingPercent: '2',
      clientOrderId,
      ...more,
    });
    const place = async (env: Env, clientOrderId: string, more: Record<string, unknown> = {}) => {
      const created = await env.protections.create(person, asked(clientOrderId, more));
      if (created.restsOn !== 'venue') throw new Error('it has to rest at the exchange');
      return created;
    };
    const stops = async (env: Env) =>
      (await env.practice.openOrders(env.acct)).value.map((o) => [
        o.venueClientOrderId,
        formatAmount(o.trigger!.price),
        formatAmount(o.remaining),
      ]);

    it('stands at the exchange without a permission of ours, follows the price with none of our passes, and is listed where it stands', async () => {
      const env = await setupPractice();
      try {
        const created = await place(env, 'trail-1');
        expect(await env.store.live()).toEqual([]);
        expect((await env.sendOwner(created)).outcome).toMatchObject({ accepted: true });
        env.setMarket('3299', '3300', '3300');
        env.setMarket('3249', '3250', '3250');
        const [row] = await env.protections.list(person, owner);
        expect(row).toMatchObject({
          kind: 'trailing_stop',
          restsOn: 'venue',
          status: 'armed',
          trailingPercent: '2',
          trailingDistance: null,
          triggerPrice: '3234',
          currentTrigger: '3234',
        });
        env.setMarket('3230', '3231', '3230');
        expect((await env.practice.positions(env.acct)).value).toEqual([]);
      } finally {
        env.close();
      }
    });

    it('is one stop however often it is asked for, also when the answer to the first press was lost', async () => {
      const env = await setupPractice();
      try {
        const first = await place(env, 'trail-1');
        env.setSubmitInterceptor(async (_prepared, next) => {
          await next();
          throw new Error('the line broke');
        });
        await env.sendOwner(first).catch(() => undefined);
        env.setSubmitInterceptor(null);
        expect(await stops(env)).toHaveLength(1);
        expect((await env.sendOwner(first)).outcome).toMatchObject({ definite: true, accepted: true });
        expect(await stops(env)).toHaveLength(1);
      } finally {
        env.close();
      }
    });

    describe('where the exchange gives it no name of ours (project-state#6129)', () => {
      const settled = (env: Env, { actionKey }: { actionKey: string }) => env.door.settleUnanswered(person, actionKey);

      it('goes without our fee, is found by its number, and is over once it has closed the trade', async () => {
        const env = await setupPractice();
        try {
          env.givesNoNames();
          const created = await place(env, 'trail-1');
          expect(created.prepared.intent).toMatchObject({ builderFee: null });
          expect((await env.sendOwner(created)).outcome).toMatchObject({ accepted: true, order: { venueClientOrderId: null } });
          env.setMarket('3299', '3300', '3300');
          const list = () => env.protections.list(person, owner);
          expect(await list()).toMatchObject([{ kind: 'trailing_stop', restsOn: 'venue', status: 'armed', currentTrigger: '3234' }]);
          env.setMarket('3230', '3231', '3230');
          env.advance(60_000);
          expect((await env.practice.positions(env.acct)).value).toEqual([]);
          expect((await env.door.orderByKey(person, created.actionKey)).order).toMatchObject({ status: 'filled' });
        } finally {
          env.close();
        }
      });

      it('is one stop when the answer was lost, and is called lapsed only once it can not arrive any more', async () => {
        const env = await setupPractice();
        try {
          env.givesNoNames();
          const first = await place(env, 'trail-1');
          env.setSubmitInterceptor(async (_prepared, next) => {
            await next();
            throw new Error('the line broke');
          });
          await env.sendOwner(first).catch(() => undefined);
          let sent = 0;
          env.setSubmitInterceptor(async (_prepared, next) => {
            sent += 1;
            return next();
          });
          expect(await settled(env, first)).toEqual({ state: 'accepted', detail: null });
          expect((await env.sendOwner(first)).outcome).toMatchObject({ definite: true, accepted: true });
          expect([sent, (await stops(env)).length]).toEqual([0, 1]);

          const next = await place(env, 'trail-2', {
            trailingPercent: '3',
            replaces: [(await env.practice.openOrders(env.acct)).value[0]!.venueOrderId!],
          });
          env.setSubmitInterceptor(async () => {
            throw new Error('it never left');
          });
          await env.sendOwner(next).catch(() => undefined);
          expect(await settled(env, next)).toEqual({ state: 'waiting', detail: null });
          env.advance(3 * 24 * 60 * 60_000);
          expect(await settled(env, next)).toEqual({ state: 'lapsed', detail: null });
        } finally {
          env.close();
        }
      });
    });

    it('takes the place of a plain stop, which stands until the new one does', async () => {
      const env = await setupPractice();
      try {
        const plain = await env.protections.create(person, {
          ...asked('plain'),
          kind: 'stop_loss',
          trailingPercent: undefined,
          triggerPrice: '2900',
        });
        if (plain.restsOn !== 'venue') throw new Error('it has to rest at the exchange');
        await env.sendOwner(plain);
        const old = plain.prepared.venueClientOrderId!;
        // A second whole stop beside it is refused, unless it says which one it replaces.
        await expect(place(env, 'trail-1')).rejects.toThrow();
        const next = await place(env, 'trail-1', { replaces: [old] });
        expect((await stops(env)).map(([id]) => id)).toEqual([old]);
        await env.sendOwner(next);
        expect((await stops(env)).map(([, at]) => at).sort()).toEqual(['2900', '2940']);
        const off = await env.door.prepare(person, {
          owner,
          signer: { role: 'owner', address: owner },
          intent: { kind: 'cancel_order', symbol: ETH, clientOrderKey: `protection:${owner}:stop_loss:plain` },
          replacedBy: next.prepared.venueClientOrderId,
        });
        await env.sendOwner(off);
        expect((await stops(env)).map(([, at]) => at)).toEqual(['2940']);
      } finally {
        env.close();
      }
    });

    it('says in words what it does not take, and moves by no hand', async () => {
      const env = await setupPractice();
      try {
        await expect(place(env, 'x', { trailingDistance: '50' })).rejects.toThrow(/not by both/);
        await expect(place(env, 'x', { trailingPercent: '100' })).rejects.toThrow(/no price left/);
        await expect(place(env, 'x', { trailingPercent: '0' })).rejects.toThrow(/above zero/);
        await expect(place(env, 'x', { quantity: '1.5' })).rejects.toMatchObject({ code: 'trade.protection_above_position' });
        await expect(place(env, 'x', { kind: 'stop_loss', triggerPrice: '2900' })).rejects.toMatchObject({
          code: 'trade.conditional_field_unsupported',
        });
        await env.sendOwner(await place(env, 'trail-1', { trailingPercent: undefined, trailingDistance: '150' }));
        const [[id, at] = []] = await stops(env);
        expect(at).toBe('2850');
        await expect(
          env.protections.move(person, { owner, symbol: ETH, venueClientOrderId: id, triggerPrice: '2900' }),
        ).rejects.toMatchObject({ code: 'trade.trigger_move_not_offered' });
      } finally {
        env.close();
      }
    });
  });

  // Catches: sendFresh cancelling a firing engine stop as position_closed when mark is unreadable (e.g., markets() read before first price tick after restart),
  // leaving the open position permanently unprotected on the exchange.
  it('keeps a firing stop alive when mark is unreadable and closes the position once mark returns', async () => {
    const env = await setupPractice();
    try {
      const made = await env.protections.create(
        person,
        {
          owner,
          symbol: ETH,
          kind: 'stop_market',
          side: 'sell',
          quantity: '1',
          triggerSource: 'index',
          triggerPrice: '2900',
          clientOrderId: 'stop-away-mark',
        },
        REGION,
      );
      if (made.restsOn !== 'engine') throw new Error('expected engine stop');
      const stopId = made.protection.id;

      // Simulate crash right after moving armed -> firing before any try was prepared.
      // PracticeVenue restarts before the first price tick arrives: markets() returns mark.known === false,
      // and prices arrive just before positions() reads the live 1 ETH long.
      expect(await env.store.move(stopId, 'armed', 'firing', new Date(TEST_NOW_MS))).toBe(true);
      env.restartBeforeFeed();
      expect((await env.practice.markets(null)).value.find((m) => m.symbol === ETH)?.mark.known).toBe(false);
      env.setOnMarkets(() => {
        env.setOnMarkets(null);
        env.setMarket('2849', '2850', '2850', '2850');
      });

      env.advance(1_000);
      await env.protections.tick();

      // Position is still open on the practice exchange: the stop MUST stay firing (NOT cancelled as position_closed).
      expect(await env.store.get(USER, stopId)).toMatchObject({ status: 'firing', cancelReason: null });
      expect((await env.practice.positions(env.acct)).value.find((pos) => pos.symbol === ETH)?.size).toBe(a('1'));

      // Next tick reads the now-known mark and closes the position once.
      env.advance(1_000);
      await env.protections.tick();

      expect(await env.store.get(USER, stopId)).toMatchObject({ status: 'fired', failure: null });
      expect((await env.practice.positions(env.acct)).value.find((pos) => pos.symbol === ETH)).toBeUndefined();
      expect((await env.practice.fills(env.acct, new Date(0))).value.filter((f) => f.side === 'sell')).toHaveLength(1);
    } finally {
      env.close();
    }
  });

  // Catches: send() marking a firing stop permanently failed when a previous IOC try ended and mark is unreadable during the ranPast check.
  it('keeps a firing stop alive after an ended IOC try when mark is unreadable, then sends fresh once mark returns past worst', async () => {
    const env = await setupPractice();
    try {
      const made = await env.protections.create(
        person,
        {
          owner,
          symbol: ETH,
          kind: 'stop_market',
          side: 'sell',
          quantity: '1',
          triggerSource: 'index',
          triggerPrice: '2900',
          clientOrderId: 'stop-ranpast-away',
        },
        REGION,
      );
      if (made.restsOn !== 'engine') throw new Error('expected engine stop');
      const stopId = made.protection.id;

      // First try at mark 2850 (worst = 2565): reply lost and never reaches venue.
      let dropFirst = true;
      env.setSubmitInterceptor(async (prepared, next) => {
        if (dropFirst && prepared.intent.kind === 'place_order') {
          dropFirst = false;
          return { definite: false, reason: 'connection_lost' };
        }
        return next();
      });
      env.advance(1_000);
      env.setMarket('2849', '2850', '2850', '2850');
      await env.protections.tick();
      expect(await env.store.get(USER, stopId)).toMatchObject({ status: 'firing' });

      // Next tick: try #1 reaches the venue after book dropped below worst (2400 < 2565) so IOC fills nothing,
      // then practice venue restarts before ranPast checks markets() (mark.known === false), and prices return right
      // after markets() so positions() succeeds cleanly and exercises send()'s explicit missing-mark branch.
      env.setSubmitInterceptor(async (prepared, next) => {
        const res = await next();
        if (prepared.intent.kind === 'place_order') {
          env.restartBeforeFeed();
          env.setOnMarkets(() => {
            env.setOnMarkets(null);
            env.setMarket('2399', '2400', '2400', '2400');
          });
        }
        return res;
      });
      env.advance(1_000);
      env.setMarket('2399', '2400', '2400', '2400');
      await env.protections.tick();

      // Must NOT fail permanently while mark is unreadable; explicit missing-mark note must be recorded.
      expect(await env.store.get(USER, stopId)).toMatchObject({
        status: 'firing',
        failure: `our engine could not read a mark price for ${ETH}; it tries again on every pass`,
      });
      expect((await env.practice.positions(env.acct)).value.find((pos) => pos.symbol === ETH)?.size).toBe(a('1'));

      // Next tick reads the now-known mark at 2400 (< worst 2565), sends fresh try #2, and closes the position once.
      env.setSubmitInterceptor(null);
      env.advance(1_000);
      await env.protections.tick();

      expect(await env.store.get(USER, stopId)).toMatchObject({ status: 'fired', failure: null });
      expect((await env.practice.positions(env.acct)).value.find((pos) => pos.symbol === ETH)).toBeUndefined();
      expect((await env.practice.fills(env.acct, new Date(0))).value.filter((f) => f.side === 'sell')).toHaveLength(1);
    } finally {
      env.close();
    }
  });

  // Catches: a position closed and reopened on the same side while a firing stop waits on an unreadable mark
  // getting closed by the old stop instead of cancelling it as position_closed.
  it('cancels a firing stop as position_closed if the original position closed and a new same-side position opened before recovery', async () => {
    const env = await setupPractice();
    try {
      const made = await env.protections.create(
        person,
        {
          owner,
          symbol: ETH,
          kind: 'stop_market',
          side: 'sell',
          quantity: '1',
          triggerSource: 'index',
          triggerPrice: '2900',
          clientOrderId: 'stop-reopened-away',
        },
        REGION,
      );
      if (made.restsOn !== 'engine') throw new Error('expected engine stop');
      const stopId = made.protection.id;

      // Move stop to firing while mark is unreadable, leaving a missing-mark note on the row.
      expect(await env.store.move(stopId, 'armed', 'firing', new Date(TEST_NOW_MS))).toBe(true);
      env.restartBeforeFeed();
      env.setOnMarkets(() => {
        env.setOnMarkets(null);
        env.setMarket('2849', '2850', '2850', '2850');
      });
      env.advance(1_000);
      await env.protections.tick();
      expect(await env.store.get(USER, stopId)).toMatchObject({
        status: 'firing',
        failure: `our engine could not read a mark price for ${ETH}; it tries again on every pass`,
      });

      // Before the next pass, the trader closes the old long and opens a brand-new 1 ETH long.
      env.advance(1_000);
      expect(
        (
          await env.sendOwner(
            await env.door.prepare(person, {
              owner,
              signer: { role: 'owner', address: owner },
              intent: {
                kind: 'place_order',
                symbol: ETH,
                side: 'sell',
                type: 'market',
                amount: a('1'),
                price: a('2600'),
                timeInForce: 'IOC',
                reduceOnly: true,
                clientOrderKey: `order:${owner}:practice-close-before-reopen`,
                builderFee: null,
              },
            }),
          )
        ).outcome,
      ).toMatchObject({ accepted: true, order: { filled: a('1') } });
      env.advance(1_000);
      expect(
        (
          await env.sendOwner(
            await env.door.prepare(person, {
              owner,
              signer: { role: 'owner', address: owner },
              intent: {
                kind: 'place_order',
                symbol: ETH,
                side: 'buy',
                type: 'market',
                amount: a('1'),
                price: a('3000'),
                timeInForce: 'IOC',
                reduceOnly: false,
                clientOrderKey: `order:${owner}:practice-reopen-same-side`,
                builderFee: null,
              },
            }),
          )
        ).outcome,
      ).toMatchObject({ accepted: true, order: { filled: a('1') } });

      // Next tick must see positionEnded === true, clear the stale note, cancel the old stop, and leave the new long open.
      env.advance(1_000);
      await env.protections.tick();
      expect(await env.store.get(USER, stopId)).toMatchObject({ status: 'cancelled', cancelReason: 'position_closed', failure: null });
      expect((await env.practice.positions(env.acct)).value.find((pos) => pos.symbol === ETH)?.size).toBe(a('1'));
    } finally {
      env.close();
    }
  });

  // Control: a firing stop whose position really was closed is still cancelled as position_closed even when mark is unreadable.
  it('still cancels a firing stop as position_closed when the position is actually gone even if mark is unreadable', async () => {
    const env = await setupPractice();
    try {
      const made = await env.protections.create(
        person,
        {
          owner,
          symbol: ETH,
          kind: 'stop_market',
          side: 'sell',
          quantity: '1',
          triggerSource: 'index',
          triggerPrice: '2900',
          clientOrderId: 'stop-closed-away',
        },
        REGION,
      );
      if (made.restsOn !== 'engine') throw new Error('expected engine stop');
      const stopId = made.protection.id;

      // Close the position, move stop to firing, and restart venue before prices arrive (mark.known === false).
      expect(
        (
          await env.sendOwner(
            await env.door.prepare(person, {
              owner,
              signer: { role: 'owner', address: owner },
              intent: {
                kind: 'place_order',
                symbol: ETH,
                side: 'sell',
                type: 'market',
                amount: a('1'),
                price: a('2700'),
                timeInForce: 'IOC',
                reduceOnly: true,
                clientOrderKey: `order:${owner}:practice-close-manual`,
                builderFee: null,
              },
            }),
          )
        ).outcome,
      ).toMatchObject({ accepted: true, order: { filled: a('1') } });
      expect(await env.store.move(stopId, 'armed', 'firing', new Date(TEST_NOW_MS))).toBe(true);
      env.restartBeforeFeed();

      env.advance(1_000);
      await env.protections.tick();
      expect(await env.store.get(USER, stopId)).toMatchObject({ status: 'cancelled', cancelReason: 'position_closed' });
    } finally {
      env.close();
    }
  });
});

describe(
  'engine protections feed_stale recovery and partial IOC fills against practice exchange (project-state#5683)',
  { timeout: 60_000 },
  () => {
    const ETH_COINS: readonly ListedCoin[] = [
      { coin: 'ETH', dex: null, szDecimals: 4, maxLeverage: 20, onlyIsolated: false, marginTiers: [{ from: '0', maxLeverage: 20 }] },
    ];

    async function setupPractice() {
      let clockMs = TEST_NOW_MS;
      const dir = mkdtempSync(join(PRACTICE_FILES, 'protections-feed-partial-'));
      const dbPath = join(dir, 'practice.sqlite');
      const practiceStore = new PracticeStore(dbPath);
      const practice = new PracticeVenue({
        id: 'practice',
        displayName: 'Practice',
        appEnv: 'test',
        chainId: 421_614,
        deposit: null,
        clock: () => new Date(clockMs),
        store: practiceStore,
        markets: ETH_COINS,
        start: a('100000'),
        addresses: null,
        history: {
          candles: async () => [],
          candlesSoFar: async ({ endMs }) => ({ rows: [], wholeToMs: endMs }),
          fundingHistory: async () => [],
          wideBook: async ({ coin }) => ({ coin, timeMs: clockMs, bids: [], asks: [] }),
        },
      });
      const setMarket = (bid: string, ask: string, opts: { mark: string; oracle?: string; bidSz?: string; askSz?: string }) => {
        const oracle = opts.oracle ?? opts.mark;
        practice.onBook({
          coin: 'ETH',
          timeMs: clockMs,
          bids: [{ px: bid, sz: opts.bidSz ?? '500' }],
          asks: [{ px: ask, sz: opts.askSz ?? '500' }],
        });
        practice.onPrices({
          coin: 'ETH',
          mark: opts.mark,
          oracle,
          dayOpen: opts.mark,
          funding: null,
          openInterest: null,
          dayBaseVolume: null,
          dayVolume: null,
        });
      };
      setMarket('2999', '3000', { mark: '3000' });

      let submitInterceptor:
        ((prepared: PreparedVenueAction, next: () => ReturnType<PracticeVenue['submit']>) => ReturnType<PracticeVenue['submit']>) | null =
        null;
      let zeroTerminalRemaining = false;
      const stripRemaining = <T extends { status: string; remaining: ReturnType<typeof a> } | null>(order: T): T =>
        order && zeroTerminalRemaining && order.status !== 'open' && order.status !== 'partially_filled'
          ? ({ ...order, remaining: a('0') } as T)
          : order;
      const wrappedVenue = new Proxy({} as PracticeVenue, {
        get(_unused, prop, receiver) {
          if (prop === 'submit') {
            return async (prepared: PreparedVenueAction, sig: Parameters<PracticeVenue['submit']>[1]) => {
              const run = async () => {
                const res = await practice.submit(prepared, sig);
                if (zeroTerminalRemaining && res.definite && res.accepted && res.order) {
                  return { ...res, order: stripRemaining(res.order) };
                }
                return res;
              };
              return submitInterceptor ? submitInterceptor(prepared, run) : run();
            };
          }
          if (prop === 'orderByClientId') {
            return async (...args: Parameters<PracticeVenue['orderByClientId']>) => {
              const res = await practice.orderByClientId(...args);
              return zeroTerminalRemaining ? { ...res, value: stripRemaining(res.value) } : res;
            };
          }
          const value = Reflect.get(practice, prop, receiver) as unknown;
          return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(practice) : value;
        },
      });

      const listings = new MemoryVenueListingStore();
      await listings.appendListing({
        venueId: 'practice',
        symbol: ETH,
        version: 1,
        change: 'listing',
        opensAt: new Date('2026-01-01T00:00:00.000Z'),
        delistsAt: null,
        routing: 'show',
        approvalId: `test-stack-listing:practice:${ETH}`,
        proposerId: 'TEST fixture',
        approverId: 'TEST fixture approval',
        executorId: 'TEST fixture',
        reason: 'TEST fixture listing',
        recordedAt: new Date('2026-01-01T00:00:00.000Z'),
      });
      const actionStore = new InMemoryPreparedActionStore();
      const door = new UserVenueDoor({
        connect: async () => wrappedVenue,
        appEnv: 'test',
        store: actionStore,
        stepUp: { check: async () => ({ ok: true }) } as never,
        builder: { address: BUILDER, feeBps: a('1') },
        listings: new StoreVenueRoutingGate(listings),
        slippageCapBps: 500,
        closeSlippageBps: CLOSE_BPS,
        ordersPageMax: 100,
        now: () => new Date(clockMs),
        recoverSigner,
      } as never);
      const store = new InMemoryEngineProtectionStore();
      const keys = new InMemoryServerAgentKeyStore();
      const keySeed = 'TEST-only-seed-for-protections-feed-partial-tests';
      const freeze = new MemoryFreezeRead();
      const now = () => new Date(clockMs);
      const exits = new VenueEntryExits({
        door,
        store: new InMemoryEntryExitStore(),
        keys: new ServerAgentKeys({ store: keys, keySeed, now }),
        notices: { failed: async () => undefined },
        liveTier: async () => 'basic',
        closeSlippageBps: CLOSE_BPS,
        freeze,
        now,
      });
      const protections = new VenueProtections({
        door,
        store,
        entryExits: exits,
        keys,
        keySeed,
        closeSlippageBps: CLOSE_BPS,
        liveTier: async () => 'basic',
        freeze,
        now,
      });

      const sendOwner = async (prepared: { actionKey: string; prepared: PreparedVenueAction }) =>
        door.submit(person, prepared.actionKey, await signed(prepared.prepared));

      expect(
        (
          await sendOwner(
            await door.prepare(person, {
              owner,
              signer: { role: 'owner', address: owner },
              intent: { kind: 'approve_builder_fee', builder: BUILDER, maxFeeBps: a('1') },
              actionKey: `builder-fee:${owner}:feed-partial`,
            }),
          )
        ).outcome,
      ).toMatchObject({ accepted: true });
      expect((await sendOwner(await protections.prepareAgent(person, owner))).outcome).toMatchObject({ accepted: true });
      expect(
        (
          await sendOwner(
            await door.prepare(person, {
              owner,
              signer: { role: 'owner', address: owner },
              intent: {
                kind: 'place_order',
                symbol: ETH,
                side: 'buy',
                type: 'market',
                amount: a('1'),
                price: a('3100'),
                timeInForce: 'IOC',
                reduceOnly: false,
                clientOrderKey: `order:${owner}:practice-open-fp`,
                builderFee: null,
              },
            }),
          )
        ).outcome,
      ).toMatchObject({ accepted: true, order: { filled: a('1') } });

      const acct: UserVenueAccount = { venueId: 'practice', owner, subAccount: null };
      return {
        practice,
        actionStore,
        door,
        store,
        protections,
        acct,
        setMarket,
        sendOwner,
        advance: (ms: number) => {
          clockMs += ms;
        },
        setSubmitInterceptor: (fn: typeof submitInterceptor) => {
          submitInterceptor = fn;
        },
        setZeroTerminalRemaining: (on: boolean) => {
          zeroTerminalRemaining = on;
        },
        close() {
          practiceStore.close();
          rmSync(dir, { recursive: true, force: true });
        },
      };
    }

    // Catches: a definite feed_stale refusal on an already-prepared stop try permanently failing the stop while the position stays open.
    it('keeps a firing stop alive through a definite feed_stale refusal and closes with a fresh key once the feed returns', async () => {
      const env = await setupPractice();
      try {
        const made = await env.protections.create(
          person,
          {
            owner,
            symbol: ETH,
            kind: 'stop_market',
            side: 'sell',
            quantity: '1',
            triggerSource: 'index',
            triggerPrice: '2900',
            clientOrderId: 'stop-feed-stale',
          },
          REGION,
        );
        if (made.restsOn !== 'engine') throw new Error('expected engine stop');
        const stopId = made.protection.id;

        // Trigger the stop, let try 1 prepare & sign, then drop its first submit before reaching the venue.
        env.setMarket('2849', '2850', { mark: '2850' });
        env.setSubmitInterceptor(async () => ({ definite: false, reason: 'connection_lost' }));
        env.advance(1_000);
        await env.protections.tick();
        expect(await env.store.get(USER, stopId)).toMatchObject({ status: 'firing' });

        // Feed goes away (onAway keeps mark.known === true, so submit hits a real PracticeVenue definite feed_stale refusal!).
        env.setSubmitInterceptor(null);
        env.practice.onAway(['ETH'], 'no new price for a minute');
        env.advance(1_000);
        await env.protections.tick();

        // Stop MUST stay firing (NOT failed!) while feed is stale, and another tick while still stale must not mint extra keys.
        expect(await env.store.get(USER, stopId)).toMatchObject({ status: 'firing' });
        const storedAfterFirstStale = await env.door.storedByPrefix(person, `protection:fire:${owner}:stop-feed-stale`);
        env.advance(1_000);
        await env.protections.tick();
        expect(await env.store.get(USER, stopId)).toMatchObject({ status: 'firing' });
        expect((await env.door.storedByPrefix(person, `protection:fire:${owner}:stop-feed-stale`)).length).toBe(
          storedAfterFirstStale.length,
        );

        // Feed returns live at the same price (not past worst!): next tick must send try 2 and close the position cleanly.
        env.advance(1_000);
        env.setMarket('2849', '2850', { mark: '2850' });
        await env.protections.tick();

        expect(await env.store.get(USER, stopId)).toMatchObject({ status: 'fired', failure: null });
        expect((await env.practice.positions(env.acct)).value.find((pos) => pos.symbol === ETH)).toBeUndefined();
        expect((await env.practice.fills(env.acct, new Date(0))).value.filter((f) => f.side === 'sell')).toHaveLength(1);
      } finally {
        env.close();
      }
    });

    // Catches: a firing stop that hit feed_stale closing a brand-new same-side position opened after the original closed.
    it('cancels a feed_stale firing stop as position_closed if the original position closed and reopened on the same side', async () => {
      const env = await setupPractice();
      try {
        const made = await env.protections.create(
          person,
          {
            owner,
            symbol: ETH,
            kind: 'stop_market',
            side: 'sell',
            quantity: '1',
            triggerSource: 'index',
            triggerPrice: '2900',
            clientOrderId: 'stop-feed-stale-reopen',
          },
          REGION,
        );
        if (made.restsOn !== 'engine') throw new Error('expected engine stop');
        const stopId = made.protection.id;

        env.setMarket('2849', '2850', { mark: '2850' });
        env.setSubmitInterceptor(async () => ({ definite: false, reason: 'connection_lost' }));
        env.advance(1_000);
        await env.protections.tick();

        env.setSubmitInterceptor(null);
        env.practice.onAway(['ETH'], 'no new price for a minute');
        env.advance(1_000);
        await env.protections.tick();
        expect(await env.store.get(USER, stopId)).toMatchObject({ status: 'firing' });

        // Feed comes back, trader manually closes old long and opens a new 1 ETH long before the next protection tick.
        env.advance(1_000);
        env.setMarket('2849', '2850', { mark: '2850' });
        expect(
          (
            await env.sendOwner(
              await env.door.prepare(person, {
                owner,
                signer: { role: 'owner', address: owner },
                intent: {
                  kind: 'place_order',
                  symbol: ETH,
                  side: 'sell',
                  type: 'market',
                  amount: a('1'),
                  price: a('2600'),
                  timeInForce: 'IOC',
                  reduceOnly: true,
                  clientOrderKey: `order:${owner}:fp-close-old`,
                  builderFee: null,
                },
              }),
            )
          ).outcome,
        ).toMatchObject({ accepted: true, order: { filled: a('1') } });
        env.advance(1_000);
        expect(
          (
            await env.sendOwner(
              await env.door.prepare(person, {
                owner,
                signer: { role: 'owner', address: owner },
                intent: {
                  kind: 'place_order',
                  symbol: ETH,
                  side: 'buy',
                  type: 'market',
                  amount: a('1'),
                  price: a('3000'),
                  timeInForce: 'IOC',
                  reduceOnly: false,
                  clientOrderKey: `order:${owner}:fp-reopen-new`,
                  builderFee: null,
                },
              }),
            )
          ).outcome,
        ).toMatchObject({ accepted: true, order: { filled: a('1') } });

        env.advance(1_000);
        await env.protections.tick();
        expect(await env.store.get(USER, stopId)).toMatchObject({ status: 'cancelled', cancelReason: 'position_closed', failure: null });
        expect((await env.practice.positions(env.acct)).value.find((pos) => pos.symbol === ETH)?.size).toBe(a('1'));
      } finally {
        env.close();
      }
    });

    // Catches: judge() marking a stop terminal 'fired' after a partial IOC fill on a thin book, leaving the remainder unprotected.
    it('keeps a stop firing after a partial IOC fill and closes the remaining size once book liquidity returns', async () => {
      const env = await setupPractice();
      try {
        const made = await env.protections.create(
          person,
          {
            owner,
            symbol: ETH,
            kind: 'stop_market',
            side: 'sell',
            quantity: '1',
            triggerSource: 'index',
            triggerPrice: '2900',
            clientOrderId: 'stop-partial-ioc',
          },
          REGION,
        );
        if (made.restsOn !== 'engine') throw new Error('expected engine stop');
        const stopId = made.protection.id;

        // Thin bid book: only 0.3 ETH available above worstPrice -> IOC fills 0.3 and cancels 0.7.
        env.setMarket('2849', '2850', { mark: '2850', bidSz: '0.3' });
        env.advance(1_000);
        await env.protections.tick();

        // 0.7 ETH is still open: stop MUST remain firing (NOT terminal 'fired') with a partial-fill note.
        expect((await env.practice.positions(env.acct)).value.find((pos) => pos.symbol === ETH)?.size).toBe(a('0.7'));
        expect(await env.store.get(USER, stopId)).toMatchObject({ status: 'firing' });

        // Before the 15s backoff elapses (with mark not past worst), ticking again must NOT send try 2 yet.
        env.advance(10_000);
        env.setMarket('2849', '2850', { mark: '2850' });
        await env.protections.tick();
        expect((await env.practice.positions(env.acct)).value.find((pos) => pos.symbol === ETH)?.size).toBe(a('0.7'));
        expect(await env.store.get(USER, stopId)).toMatchObject({ status: 'firing' });

        // Once backoff elapses, try 2 closes the remaining 0.7 ETH exactly.
        env.advance(10_000);
        env.setMarket('2849', '2850', { mark: '2850' });
        await env.protections.tick();

        expect(await env.store.get(USER, stopId)).toMatchObject({ status: 'fired', failure: null });
        expect((await env.practice.positions(env.acct)).value.find((pos) => pos.symbol === ETH)).toBeUndefined();
        const sellFills = (await env.practice.fills(env.acct, new Date(0))).value.filter((f) => f.side === 'sell');
        expect(sellFills.map((f) => formatAmount(f.amount))).toEqual(['0.3', '0.7']);
      } finally {
        env.close();
      }
    });

    // Catches: retrying a partial IOC fill on a partial-size stop using full row.quantity instead of (row.quantity - filledSoFar), over-closing the position.
    it('closes only the remaining target quantity on a partial-size stop after a partial IOC fill (never over-closes)', async () => {
      const env = await setupPractice();
      try {
        const made = await env.protections.create(
          person,
          {
            owner,
            symbol: ETH,
            kind: 'stop_market',
            side: 'sell',
            quantity: '0.5',
            triggerSource: 'index',
            triggerPrice: '2900',
            clientOrderId: 'stop-partial-half',
          },
          REGION,
        );
        if (made.restsOn !== 'engine') throw new Error('expected engine stop');
        const stopId = made.protection.id;

        // Thin bid book: 0.3 ETH available -> fills 0.3 of the 0.5 stop, leaving 0.7 position and 0.2 stop remaining.
        env.setMarket('2849', '2850', { mark: '2850', bidSz: '0.3' });
        env.advance(1_000);
        await env.protections.tick();

        expect((await env.practice.positions(env.acct)).value.find((pos) => pos.symbol === ETH)?.size).toBe(a('0.7'));
        expect(await env.store.get(USER, stopId)).toMatchObject({ status: 'firing' });

        // Liquidity returns: try 2 must close ONLY 0.2 ETH (0.5 - 0.3), leaving 0.5 ETH long untouched!
        env.advance(20_000);
        env.setMarket('2849', '2850', { mark: '2850' });
        await env.protections.tick();

        expect(await env.store.get(USER, stopId)).toMatchObject({ status: 'fired', failure: null });
        expect((await env.practice.positions(env.acct)).value.find((pos) => pos.symbol === ETH)?.size).toBe(a('0.5'));
        const sellFills = (await env.practice.fills(env.acct, new Date(0))).value.filter((f) => f.side === 'sell');
        expect(sellFills.map((f) => formatAmount(f.amount))).toEqual(['0.3', '0.2']);
      } finally {
        env.close();
      }
    });

    // Catches: Hyperliquid-shaped terminal partial fills (remaining === 0, filled < amount) and stale accepted snapshots (order: null)
    // across three tries causing filledOfTries to undercount and over-close a partial-size stop.
    it('detects Hyperliquid-shaped terminal partial fills (remaining: 0) and accounts for try 1 stored with order: null across 3 tries', async () => {
      const env = await setupPractice();
      try {
        env.setZeroTerminalRemaining(true);
        const made = await env.protections.create(
          person,
          {
            owner,
            symbol: ETH,
            kind: 'stop_market',
            side: 'sell',
            quantity: '0.5',
            triggerSource: 'index',
            triggerPrice: '2900',
            clientOrderId: 'stop-hl-partial-3',
          },
          REGION,
        );
        if (made.restsOn !== 'engine') throw new Error('expected engine stop');
        const stopId = made.protection.id;

        // Try 1: book has 0.2 ETH; venue executes 0.2 of 0.5 (remaining reported as 0), AND submit returns accepted with order: null (lagging read-back).
        env.setMarket('2849', '2850', { mark: '2850', bidSz: '0.2' });
        let triesSent = 0;
        env.setSubmitInterceptor(async (_prepared, next) => {
          triesSent += 1;
          const res = await next();
          if (triesSent === 1 && res.definite && res.accepted) {
            return { definite: true, accepted: true, venueRef: res.venueRef, order: null, asOf: res.asOf };
          }
          return res;
        });
        env.advance(1_000);
        await env.protections.tick();
        expect((await env.practice.positions(env.acct)).value.find((pos) => pos.symbol === ETH)?.size).toBe(a('0.8'));
        expect(await env.store.get(USER, stopId)).toMatchObject({ status: 'firing' });

        // Try 2 (after 15s backoff): book has 0.15 ETH -> try 1 read back via orderByKey (0.2), so try 2 sends 0.3, fills 0.15 (remaining reported as 0!).
        env.setSubmitInterceptor(null);
        env.advance(20_000);
        env.setMarket('2849', '2850', { mark: '2850', bidSz: '0.15' });
        await env.protections.tick();
        expect((await env.practice.positions(env.acct)).value.find((pos) => pos.symbol === ETH)?.size).toBe(a('0.65'));
        expect(await env.store.get(USER, stopId)).toMatchObject({ status: 'firing' });

        // Try 3 (after 15s backoff): full book -> must count try 1 (0.2) + try 2 (0.15) = 0.35, sending ONLY 0.15 (leaving 0.5 ETH long untouched!).
        env.advance(20_000);
        env.setMarket('2849', '2850', { mark: '2850', bidSz: '500' });
        await env.protections.tick();

        expect(await env.store.get(USER, stopId)).toMatchObject({ status: 'fired', failure: null });
        expect((await env.practice.positions(env.acct)).value.find((pos) => pos.symbol === ETH)?.size).toBe(a('0.5'));
        const sellFills = (await env.practice.fills(env.acct, new Date(0))).value.filter((f) => f.side === 'sell');
        expect(sellFills.map((f) => formatAmount(f.amount))).toEqual(['0.2', '0.15', '0.15']);
      } finally {
        env.close();
      }
    });
  },
);
