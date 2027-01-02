import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it, vi, afterEach, beforeEach } from 'vitest';
import { keccak256, toHex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import { StepUpCheckError } from '@intafaced/contracts/step-up-check';
import type { StepUpCheck, StepUpCheckRequest } from '@intafaced/contracts';
import { parseAmount, ZERO } from '@intafaced/ledger-client/money';
import {
  encodeVenueWire,
  venueClientOrderId,
  VenueRefusalError,
  type PlaceUserOrderIntent,
  type PreparedVenueAction,
  type UserVenueOrder,
  type VenueIntent,
} from '@intafaced/venue-contracts';
import type { Sql } from 'postgres';
import { partial } from '@intafaced/service-kit/testing';
import { startTestVenueServer, type TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import { MemoryFreezeRead } from '../quant/live-run/ports.js';
import { CoolDownGuard } from './cool-down.js';
import type { CoolDownRecord, CoolDownStore } from './cool-down-store.js';
import { DailyLossGuard } from './daily-loss-limit.js';
import { InMemoryDailyLossLimitStore } from './daily-loss-limit-store.js';
import { InMemoryEntryExitStore } from './entry-exit-store.js';
import { VenueEntryExits } from './entry-exits.js';
import { HttpUserVenue, readDepositRoute, readWalletReads } from './http-user-venue.js';
import { InMemoryServerAgentKeyStore, ServerAgentKeys } from './server-agent-keys.js';
import { TradeLimitGuard } from './trade-limit.js';
import type { TradeLimitRecord, TradeLimitStore } from './trade-limit-store.js';
import { MemoryTradingRestrictionRead } from './trading-restriction.js';
import { listedTestStore, type MemoryVenueListingStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
import {
  InMemoryPreparedActionStore,
  SqlPreparedActionStore,
  type PreparedActionStore,
  type StoredVenueAction,
} from './prepared-action-store.js';
import {
  SESSION_KEY_PREFIX,
  UserVenueDoor,
  type BuilderFeeValue,
  type ConnectedUserVenue,
  type UserVenueDoorDeps,
} from './user-venue-door.js';
import { MemoryWalletConnectionGate } from './wallet-connection.testkit.js';
const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const a = parseAmount;
const USER = '11111111-1111-4111-8111-1111111111a1';
const principal = {
  sub: USER,
  userId: USER,
  sid: '33333333-3333-4333-8333-3333333333a3',
  scopes: ['trade:read', 'trade:write'],
  tier: 'basic',
  mfa: false,
  expiresAt: new Date(TEST_NOW_MS + 600_000),
} as Principal;

const key = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade venue door')));
const owner = key.address.toLowerCase();
const signer = { role: 'owner' as const, address: owner };
async function sign(prepared: PreparedVenueAction) {
  const t = prepared.typedData as TestVenueTypedData;
  const signature = await key.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
  return { digest: prepared.digest, signature, signedBy: owner };
}

const BUILDER: BuilderFeeValue = { address: '0x00000000000000000000000000000000000000b1', feeBps: a('1') };

function stepUp(answer: 'approve' | 'required') {
  const calls: StepUpCheckRequest[] = [];
  const check: StepUpCheck = {
    async require(req) {
      calls.push(req);
      if (answer === 'required') throw new StepUpCheckError('confirm first', 'identity.step_up_required');
      return { stepUpEventId: 'step-up-test', consumedAt: null, replayed: false };
    },
  };
  return { check, calls };
}

function closeServer(server: http.Server) {
  return new Promise<void>((resolve) => {
    server.closeAllConnections();
    server.close(() => resolve());
  });
}

describe('UserVenueDoor against the TEST simulator over loopback HTTP', () => {
  let server: http.Server;
  let sim: TestVenueSimulator;
  let url: string;

  beforeAll(async () => {
    ({ server, sim, url } = await startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', chainId: 84532 }));
    const { seedTestVenue } = await import('@intafaced/venue-sim');
    await seedTestVenue(sim);
    sim.deposit({ venueId: sim.venue.id, owner, subAccount: null }, 'USDC', a('200000'), 'deposit:test:1');
    sim.deposit({ venueId: sim.venue.id, owner, subAccount: null }, 'BTC', a('1'), 'deposit:test:btc');
  });
  afterAll(async () => closeServer(server));

  function door(
    opts: {
      store?: PreparedActionStore;
      builder?: BuilderFeeValue | null;
      stepUp?: StepUpCheck;
      appEnv?: string;
      now?: () => Date;
      listings?: MemoryVenueListingStore;
      extra?: Partial<UserVenueDoorDeps>;
    } = {},
  ) {
    const store = opts.store ?? new InMemoryPreparedActionStore();
    let connects = 0;
    const d = new UserVenueDoor({
      connect: async () => {
        connects += 1;
        return HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 });
      },
      appEnv: opts.appEnv ?? 'test',
      store,
      stepUp: opts.stepUp ?? stepUp('approve').check,
      builder: opts.builder === undefined ? BUILDER : opts.builder,
      slippageCapBps: null,
      closeSlippageBps: 1000,
      now: opts.now ?? (() => new Date(TEST_NOW_MS)),
      listings: new StoreVenueRoutingGate(opts.listings ?? listedTestStore(['BTC-USDC', 'BTC-PERP'])),
      ...opts.extra,
    });
    return { d, store, connects: () => connects };
  }

  const order = (n: number, over: Partial<PlaceUserOrderIntent> = {}): PlaceUserOrderIntent => ({
    kind: 'place_order',
    symbol: 'BTC-USDC',
    side: 'buy',
    type: 'limit',
    amount: a('0.1'),
    price: a('60010'),
    timeInForce: 'GTC',
    reduceOnly: false,
    clientOrderKey: `order:${USER}:door-test:${n}`,
    builderFee: null,
    ...over,
  });

  it('council round 1: a send that landed but lost its answer, then a resend that hits a refused connection, stays not definite with its read-back', async () => {
    const store = new InMemoryPreparedActionStore();
    let refuseNext = false;
    const d = new UserVenueDoor({
      connect: async () => {
        const inner = await HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 });
        return Object.assign(Object.create(inner) as typeof inner, {
          submit: async (prepared: PreparedVenueAction, signature: Parameters<typeof inner.submit>[1]) => {
            if (refuseNext) throw new VenueRefusalError({ venueId: inner.venue.id, code: 'venue_down', detail: 'connection refused' });
            return inner.submit(prepared, signature);
          },
        });
      },
      appEnv: 'test',
      store,
      stepUp: stepUp('approve').check,
      builder: BUILDER,
      slippageCapBps: null,
      closeSlippageBps: 1000,
      now: () => new Date(TEST_NOW_MS),
      listings: new StoreVenueRoutingGate(listedTestStore(['BTC-USDC', 'BTC-PERP'])),
    });
    const actionKey = `approve-builder:${USER}:council-r1`;
    const prepared = await d.prepare(principal, {
      owner,
      signer,
      intent: { kind: 'approve_builder_fee', builder: BUILDER.address, maxFeeBps: a('1') },
      actionKey,
    });
    const signature = await sign(prepared.prepared);
    sim.switches.loseAnswers = 1;
    const first = await d.submit(principal, actionKey, signature);
    expect(first.outcome).toEqual({ definite: false, reason: 'timeout' });
    expect(await sim.builderFeeApproval(await d.account(owner), BUILDER.address).then((r) => r.value)).toBe(a('1'));
    refuseNext = true;
    const second = await d.submit(principal, actionKey, signature);
    expect(second.outcome).toEqual({ definite: false, reason: 'timeout' });
    expect(second.readBack).toEqual({ nonce: prepared.prepared.nonce });
    expect((await store.find(USER, actionKey))?.lastOutcome).toEqual({ definite: false, reason: 'timeout' });
    const fresh = await d.prepare(principal, {
      owner,
      signer,
      intent: { kind: 'approve_builder_fee', builder: BUILDER.address, maxFeeBps: a('1') },
      actionKey: `${actionKey}:b`,
    });
    await expect(d.submit(principal, `${actionKey}:b`, await sign(fresh.prepared))).rejects.toMatchObject({
      refusal: { code: 'venue_down' },
    });
  });

  it('a market the venue lists and we approved since the last list read is found at once, inside the 5s window (#11322)', async () => {
    let t = Date.UTC(2026, 10, 9, 12);
    const venueId = (await door().d.venue()).venue.id;
    const { d } = door({
      builder: null,
      now: () => new Date(t),
      listings: listedTestStore(['BTC-USDC', 'BTC-PERP', 'FRESH-USDC'], venueId),
    });
    const venue = await d.venue();
    const listed = venue.markets.bind(venue);
    const markets = vi.spyOn(venue, 'markets');
    await d.preview(principal, owner, order(46, { price: a('50000') }));
    expect(markets).toHaveBeenCalledTimes(1);
    t += 1_000;
    markets.mockImplementationOnce(async (account) => {
      const list = await listed(account);
      return { ...list, value: [...list.value, { ...list.value.find((m) => m.symbol === 'BTC-USDC')!, symbol: 'FRESH-USDC' }] };
    });
    const fresh = (n: number) => d.preview(principal, owner, order(n, { symbol: 'FRESH-USDC', side: 'sell' }));
    await expect(fresh(47)).rejects.toMatchObject({ refusal: { code: 'builder_fee_not_published' } });
    expect(markets).toHaveBeenCalledTimes(2);
    await expect(d.preview(principal, owner, order(48, { symbol: 'NOPE-USDC', side: 'sell' }))).rejects.toMatchObject({
      refusal: { code: 'unknown_market' },
    });
    expect(markets).toHaveBeenCalledTimes(2);
  });

  it('an order below the trading level is refused tier.insufficient before anything is stored; a cancel and a withdrawal stay open (J-cex-spot-01 #3)', async () => {
    const { d, store, connects } = door();
    const unverified = { ...principal, tier: 'none' } as Principal;
    await expect(d.prepare(unverified, { owner, signer, intent: order(7) })).rejects.toMatchObject({ code: 'tier.insufficient' });
    expect(await store.find(USER, order(7).clientOrderKey)).toBeNull();
    expect(connects()).toBe(0);
    const cancel = await d.prepare(unverified, {
      owner,
      signer,
      intent: { kind: 'cancel_order', symbol: 'BTC-USDC', clientOrderKey: order(7).clientOrderKey } as VenueIntent,
    });
    expect(cancel.actionKey).toBeTruthy();
    expect((await d.prepare(principal, { owner, signer, intent: order(7) })).actionKey).toBe(order(7).clientOrderKey);
    const cleared = { ...principal, tier: 'none', trd: true } as Principal;
    expect((await d.prepare(cleared, { owner, signer, intent: order(8) })).actionKey).toBe(order(8).clientOrderKey);
  });

  it('orderState prefers a recorded definite final order over lagging non-final venue read-backs', async () => {
    const store = new InMemoryPreparedActionStore();
    let byIdCalls = 0;
    let openCalls = 0;
    const laggingOrders = new Map<string, UserVenueOrder>();
    const makeDoor = () =>
      door({
        store,
        extra: {
          ordersPageMax: 50,
          connect: async () => {
            const inner = await HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 });
            return Object.assign(Object.create(inner) as typeof inner, {
              openOrders: async () => {
                openCalls += 1;
                return { venueId: inner.venue.id, value: [...laggingOrders.values()], asOf: new Date(TEST_NOW_MS + 1000) };
              },
              orderByClientId: async (_account: Parameters<typeof inner.orderByClientId>[0], cloid: string) => {
                byIdCalls += 1;
                const lagging = laggingOrders.get(cloid.toLowerCase()) ?? null;
                return { venueId: inner.venue.id, value: lagging, asOf: new Date(TEST_NOW_MS + 1000) };
              },
            });
          },
        },
      }).d;

    const d = makeDoor();
    const cases: readonly ('filled' | 'canceled' | 'rejected')[] = ['filled', 'canceled', 'rejected'];
    const keys: { actionKey: string; status: 'filled' | 'canceled' | 'rejected' }[] = [];
    for (const [idx, finalStatus] of cases.entries()) {
      const prepared = await d.prepare(principal, { owner, signer, intent: order(900 + idx) });
      const cloid = prepared.prepared.venueClientOrderId!;
      const sig = await sign(prepared.prepared);
      await store.signOnce(USER, prepared.actionKey, sig, new Date(TEST_NOW_MS));
      const baseOrder: UserVenueOrder = {
        venueOrderId: `v-final-${idx}`,
        venueClientOrderId: cloid,
        symbol: 'BTC-USDC',
        side: 'buy',
        type: 'limit',
        timeInForce: 'GTC',
        price: a('60010'),
        amount: a('0.1'),
        filled: finalStatus === 'filled' ? a('0.1') : ZERO,
        remaining: ZERO,
        averagePrice: finalStatus === 'filled' ? a('60010') : null,
        locked: ZERO,
        lockedAsset: 'USDC',
        reduceOnly: false,
        status: finalStatus,
        origin: 'user',
        originRef: null,
        label: null,
      };
      await store.recordOutcome(
        USER,
        prepared.actionKey,
        { definite: true, accepted: true, venueRef: baseOrder.venueOrderId, order: baseOrder, asOf: new Date(TEST_NOW_MS) },
        new Date(TEST_NOW_MS),
      );
      laggingOrders.set(cloid.toLowerCase(), { ...baseOrder, status: 'open', filled: ZERO, remaining: a('0.1') });
      keys.push({ actionKey: prepared.actionKey, status: finalStatus });
    }

    // Use a fresh door with an empty in-memory finishedOrders cache to verify recorded lastOutcome alone prevents regression.
    const fresh = makeDoor();
    for (const { actionKey, status } of keys) {
      const state = await fresh.orderByKey(principal, actionKey);
      expect(state).toMatchObject({ state: 'accepted', order: { status } });
    }
    const freshForPage = makeDoor();
    const page = await freshForPage.orders(principal, owner, undefined, '50');
    expect(page.orders.map((o) => [o.actionKey, o.order?.status])).toEqual(keys.map((k) => [k.actionKey, k.status]));
    expect(byIdCalls).toBe(0);
    expect(openCalls).toBe(0);

    // Negative control: a recorded non-final order ('open') still reads live venue state and transitions to final.
    const openPrep = await d.prepare(principal, { owner, signer, intent: order(910) });
    const openCloid = openPrep.prepared.venueClientOrderId!;
    await store.signOnce(USER, openPrep.actionKey, await sign(openPrep.prepared), new Date(TEST_NOW_MS));
    const openOrder: UserVenueOrder = {
      venueOrderId: 'v-open-1',
      venueClientOrderId: openCloid,
      symbol: 'BTC-USDC',
      side: 'buy',
      type: 'limit',
      timeInForce: 'GTC',
      price: a('60010'),
      amount: a('0.1'),
      filled: ZERO,
      remaining: a('0.1'),
      averagePrice: null,
      locked: a('6001'),
      lockedAsset: 'USDC',
      reduceOnly: false,
      status: 'open',
      origin: 'user',
      originRef: null,
      label: null,
    };
    await store.recordOutcome(
      USER,
      openPrep.actionKey,
      { definite: true, accepted: true, venueRef: openOrder.venueOrderId, order: openOrder, asOf: new Date(TEST_NOW_MS) },
      new Date(TEST_NOW_MS),
    );
    laggingOrders.set(openCloid.toLowerCase(), { ...openOrder, status: 'filled', filled: a('0.1'), remaining: ZERO });
    const updated = await makeDoor().orderByKey(principal, openPrep.actionKey);
    expect(updated).toMatchObject({ state: 'accepted', order: { status: 'filled' } });
    expect(byIdCalls).toBe(1);
  });

  it('caches only non-empty session-key agentApprovals and still refuses signed-out families or caches nothing for non-session keys', async () => {
    const store = new InMemoryPreparedActionStore();
    const approvalsSpy = vi.spyOn(store, 'agentApprovals');
    const { d } = door({ store });
    const venueId = (await d.venue()).venue.id;
    const sessionAccount = privateKeyToAccount(generatePrivateKey());
    const sessionAddr = sessionAccount.address.toLowerCase();
    const otherAgent = privateKeyToAccount(generatePrivateKey());
    const otherAddr = otherAgent.address.toLowerCase();
    const famA = '44444444-4444-4444-8444-4444444444a1';
    const famB = '44444444-4444-4444-8444-4444444444b2';
    const pA = { ...principal, fam: famA } as Principal;
    const pB = { ...principal, fam: famB } as Principal;
    const signBy = async (acct: typeof sessionAccount, prepared: PreparedVenueAction) => {
      const t = prepared.typedData as TestVenueTypedData;
      const signature = await acct.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
      return { digest: prepared.digest, signature, signedBy: acct.address.toLowerCase() };
    };

    const approveSession = await d.prepare(
      pA,
      {
        owner,
        signer,
        actionKey: `${SESSION_KEY_PREFIX}${USER}:${venueId}:${famA}.1`,
        intent: { kind: 'approve_agent', agentAddress: sessionAddr, agentName: 'INTAFACED', validUntil: null },
      },
      { sessionKey: true },
    );
    await d.submit(pA, approveSession.actionKey, await sign(approveSession.prepared));
    const approveOther = await d.prepare(pA, {
      owner,
      signer,
      actionKey: `agent-approve:${USER}:non-session-cache-test`,
      intent: { kind: 'approve_agent', agentAddress: otherAddr, agentName: 'assistant', validUntil: null },
    });
    await d.submit(pA, approveOther.actionKey, await sign(approveOther.prepared));

    approvalsSpy.mockClear();
    const first = await d.prepare(pA, { owner, signer: { role: 'agent', address: sessionAddr }, intent: order(920) });
    await d.submit(pA, first.actionKey, await signBy(sessionAccount, first.prepared));
    const second = await d.prepare(pA, { owner, signer: { role: 'agent', address: sessionAddr }, intent: order(921) });
    await d.submit(pA, second.actionKey, await signBy(sessionAccount, second.prepared));
    expect(approvalsSpy).toHaveBeenCalledTimes(1);

    // Different sign-in family misses the cached family set, checks the store, and refuses.
    await expect(d.prepare(pB, { owner, signer: { role: 'agent', address: sessionAddr }, intent: order(922) })).rejects.toMatchObject({
      code: 'trade.venue_session_signed_out',
      status: 403,
    });
    expect(approvalsSpy).toHaveBeenCalledTimes(2);

    // Non-session agent has empty session sign-in list and is never cached.
    approvalsSpy.mockClear();
    const nonSession1 = await d.prepare(pA, { owner, signer: { role: 'agent', address: otherAddr }, intent: order(923) });
    await d.submit(pA, nonSession1.actionKey, await signBy(otherAgent, nonSession1.prepared));
    expect(approvalsSpy).toHaveBeenCalledTimes(2);
  });

  it('parallelizes walletConnection with identity admission on order prepare while keeping live uncached wallet checks on both prepare and submit', async () => {
    const gate = new MemoryWalletConnectionGate();
    gate.connect(USER, owner);
    const restriction = new MemoryTradingRestrictionRead();

    let inFlight = 0;
    let releaseBarrier!: () => void;
    const barrier = new Promise<void>((resolve) => {
      releaseBarrier = resolve;
    });
    let liveChecks = 0;
    const origAssertLive = gate.assertLive.bind(gate);
    gate.assertLive = async (userId, addr) => {
      liveChecks += 1;
      if (liveChecks === 1) {
        inFlight += 1;
        if (inFlight === 2) releaseBarrier();
        await barrier;
      }
      return origAssertLive(userId, addr);
    };
    const origRead = restriction.read.bind(restriction);
    let identityReads = 0;
    restriction.read = async (userId) => {
      identityReads += 1;
      if (identityReads === 1) {
        inFlight += 1;
        if (inFlight === 2) releaseBarrier();
        await barrier;
      }
      return origRead(userId);
    };

    const { d } = door({ extra: { walletConnection: gate, tradingRestriction: restriction } });
    const prepared = await d.prepare(principal, { owner, signer, intent: order(930) });
    expect(inFlight).toBe(2);
    expect(liveChecks).toBe(1);

    const submitted = await d.submit(principal, prepared.actionKey, await sign(prepared.prepared));
    expect(submitted.outcome).toMatchObject({ definite: true, accepted: true });
    expect(liveChecks).toBe(2);

    // Disconnecting after prepare must still fail on submit (never cached).
    const second = await d.prepare(principal, { owner, signer, intent: order(931) });
    gate.disconnect(USER, owner);
    await expect(d.submit(principal, second.actionKey, await sign(second.prepared))).rejects.toMatchObject({
      code: 'trade.wallet_connection_none',
      status: 412,
    });
  });

  it('prefetches dailyLoss, coolDown, and tradeLimit reads in parallel without firing lower-guard side effects on refusal', async () => {
    const dailyStore = new InMemoryDailyLossLimitStore();
    let coolRow: CoolDownRecord | null = null;
    let coolNoteWarnedCalls = 0;
    let tradeRow: TradeLimitRecord | null = null;

    let started = 0;
    let releaseAll!: () => void;
    const allStarted = new Promise<void>((resolve) => {
      releaseAll = resolve;
    });
    let barrierArmed = true;
    const waitAll = async () => {
      if (!barrierArmed) return;
      started += 1;
      if (started === 3) releaseAll();
      await allStarted;
    };

    let dailyGets = 0;
    let coolGets = 0;
    let tradeGets = 0;
    const origDailyGet = dailyStore.get.bind(dailyStore);
    dailyStore.get = async (key) => {
      dailyGets += 1;
      await waitAll();
      return origDailyGet(key);
    };
    const coolStore: CoolDownStore = {
      get: async () => {
        coolGets += 1;
        await waitAll();
        return coolRow;
      },
      update: async (_k, fn) => (coolRow = fn(coolRow)),
      noteWarned: async () => {
        coolNoteWarnedCalls += 1;
      },
      warned: async () => [],
      holding: async () => [],
      pausing: async () => [],
    };
    const tradeStore: TradeLimitStore = {
      get: async () => {
        tradeGets += 1;
        await waitAll();
        return tradeRow;
      },
      update: async (_k, fn) => (tradeRow = fn(tradeRow)),
    };

    let fillsCalls = 0;
    let historyCalls = 0;
    const now = () => new Date(TEST_NOW_MS);
    const { d } = door({
      extra: {
        connect: async () => {
          const inner = await HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 });
          return Object.assign(Object.create(inner) as typeof inner, {
            fills: async (...args: Parameters<typeof inner.fills>) => {
              fillsCalls += 1;
              return inner.fills(...args);
            },
            orderHistory: async (...args: Parameters<typeof inner.orderHistory>) => {
              historyCalls += 1;
              return inner.orderHistory(...args);
            },
          });
        },
        dailyLoss: new DailyLossGuard({ store: dailyStore, now }),
        coolDown: new CoolDownGuard({ store: coolStore, now }),
        tradeLimit: new TradeLimitGuard({ store: tradeStore, now }),
      },
    });

    const prepared = await d.prepare(principal, { owner, signer, intent: order(940) });
    expect(started).toBe(3);
    expect([dailyGets, coolGets, tradeGets]).toEqual([1, 1, 1]);

    barrierArmed = false;
    const sent = await d.submit(principal, prepared.actionKey, await sign(prepared.prepared));
    expect(sent.outcome).toMatchObject({ definite: true, accepted: true });
    expect([dailyGets, coolGets, tradeGets]).toEqual([2, 2, 2]);

    // When dailyLoss refuses, coolDown and tradeLimit must not touch the venue or write warnings.
    const venueId = (await d.venue()).venue.id;
    await dailyStore.update({ userId: USER, venueId, owner }, () => ({
      userId: USER,
      venueId,
      owner,
      asset: 'USDC',
      active: { mode: 'blocking', limit: a('50') },
      pending: null,
      reachedAt: new Date(TEST_NOW_MS),
      createdAt: new Date(TEST_NOW_MS),
      updatedAt: new Date(TEST_NOW_MS),
    }));
    coolRow = {
      userId: USER,
      venueId,
      owner,
      active: { mode: 'advisory', minutes: 60 },
      pending: null,
      heldUntil: null,
      createdAt: new Date(TEST_NOW_MS),
      updatedAt: new Date(TEST_NOW_MS),
    };
    tradeRow = {
      userId: USER,
      venueId,
      owner,
      active: { mode: 'advisory', perHour: 1, perDay: null },
      pending: null,
      countsFrom: new Date(TEST_NOW_MS - 1000),
      createdAt: new Date(TEST_NOW_MS),
      updatedAt: new Date(TEST_NOW_MS),
    };
    await expect(d.prepare(principal, { owner, signer, intent: order(941) })).rejects.toMatchObject({
      code: 'trade.daily_loss_limit_reached',
      status: 422,
    });
    expect(coolNoteWarnedCalls).toBe(0);
    expect(fillsCalls).toBe(0);
    expect(historyCalls).toBe(0);
  });

  it('coverParts.settle skips door.stored DB reads on non-place_orders submits', async () => {
    const { d } = door();
    const storedSpy = vi.spyOn(d, 'stored');
    const now = () => new Date(TEST_NOW_MS);
    const exits = new VenueEntryExits({
      door: d,
      store: new InMemoryEntryExitStore(),
      keys: new ServerAgentKeys({ store: new InMemoryServerAgentKeyStore(), keySeed: 'intafaced unit TEST cover skip', now }),
      notices: { failed: async () => {} },
      closeSlippageBps: 1000,
      liveTier: async () => 'basic',
      freeze: new MemoryFreezeRead(),
      now,
    });
    const cover = exits.coverParts(principal, 'DE');

    const placed = await d.prepare(principal, { owner, signer, intent: order(950, { price: a('40000') }) });
    const placedSent = await d.submit(principal, placed.actionKey, await sign(placed.prepared), { beforeFirstSend: cover.save });
    await cover.settle(placedSent);

    const cancelled = await d.prepare(principal, {
      owner,
      signer,
      intent: { kind: 'cancel_order', symbol: 'BTC-USDC', clientOrderKey: order(950).clientOrderKey },
    });
    const cancelledSent = await d.submit(principal, cancelled.actionKey, await sign(cancelled.prepared), { beforeFirstSend: cover.save });
    await cover.settle(cancelledSent);

    const refused = await d.prepare(principal, { owner, signer, intent: order(951, { amount: a('1000'), price: a('40000') }) });
    const refusedSent = await d.submit(principal, refused.actionKey, await sign(refused.prepared), { beforeFirstSend: cover.save });
    expect(refusedSent.outcome).toMatchObject({ definite: true, accepted: false });
    await cover.settle(refusedSent);

    expect(storedSpy).not.toHaveBeenCalled();
  });
});

describe('the deposit route and a withdrawal read back through the door (J-wallet-09 #3, #5)', () => {
  const ROUTE = {
    chainId: 84532,
    token: '0x000000000000000000000000000000000000d011',
    tokenDecimals: 6,
    address: '0x00000000000000000000000000000000de905170',
    asset: 'USDC',
    minimum: '5',
    confirmations: 3,
    network: 'TEST chain',
    warning: 'TEST: send only TEST USDC on TEST chain.',
    credits: 'sender' as const,
    arrivalSeconds: 60,
  };
  let server: http.Server;
  let sim: TestVenueSimulator;
  let url: string;
  beforeAll(async () => {
    ({ server, sim, url } = await startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', chainId: 84532, deposit: ROUTE }));
  });
  afterAll(async () => closeServer(server));
  const door = (opts: { store?: PreparedActionStore; now?: () => Date; connect?: UserVenueDoorDeps['connect'] } = {}) =>
    new UserVenueDoor({
      connect: opts.connect ?? (() => HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 })),
      appEnv: 'test',
      store: opts.store ?? new InMemoryPreparedActionStore(),
      stepUp: stepUp('approve').check,
      builder: BUILDER,
      slippageCapBps: null,
      closeSlippageBps: 1000,
      listings: new StoreVenueRoutingGate(listedTestStore(['BTC-USDC', 'BTC-PERP'])),
      now: opts.now ?? (() => new Date(TEST_NOW_MS)),
    });

  it('status names where the browser reads the person’s own wallet when the venue names it, and only a well-formed one', async () => {
    const named = { baseUrl: 'https://api.hyperliquid-testnet.xyz', perpDexs: ['xyz'] };
    const withReads = (walletReads: unknown) =>
      new UserVenueDoor({
        connect: () =>
          HttpUserVenue.connect({
            baseUrl: url,
            timeoutMs: 2000,
            fetch: async (input, init) => {
              const res = await fetch(input, init);
              if (new URL(String(input)).pathname !== '/venue') return res;
              const body = (await res.json()) as Record<string, unknown>;
              return new Response(JSON.stringify({ ...body, walletReads }), { status: res.status });
            },
          }),
        appEnv: 'test',
        store: new InMemoryPreparedActionStore(),
        stepUp: stepUp('approve').check,
        builder: BUILDER,
        slippageCapBps: null,
        closeSlippageBps: 1000,
        listings: new StoreVenueRoutingGate(listedTestStore(['BTC-USDC', 'BTC-PERP'])),
        now: () => new Date(TEST_NOW_MS),
      });
    expect(await withReads(named).status()).toMatchObject({ available: true, walletReads: named });
    expect(await withReads({ baseUrl: 'http://api.hyperliquid-testnet.xyz', perpDexs: [] }).status()).toMatchObject({ walletReads: null });
    expect(readWalletReads(named)).toEqual(named);
    expect(readWalletReads(null)).toBeNull();
    expect(readWalletReads({ baseUrl: 'https://api.hyperliquid-testnet.xyz/info', perpDexs: [] })).toBeNull();
    expect(readWalletReads({ baseUrl: 'https://api.hyperliquid-testnet.xyz' })).toBeNull();
    expect(readWalletReads({ baseUrl: 'https://api.hyperliquid-testnet.xyz', perpDexs: ['XYZ'] })).toBeNull();
    expect(readWalletReads({ baseUrl: 'https://a.b;connect-src *', perpDexs: [] })).toBeNull();
  });

  it('a route that is named but malformed is not used: no deposit is offered rather than a wrong address', () => {
    expect(readDepositRoute(ROUTE)).toEqual(ROUTE);
    const bare = {
      chainId: ROUTE.chainId,
      token: ROUTE.token,
      tokenDecimals: ROUTE.tokenDecimals,
      address: ROUTE.address,
      asset: ROUTE.asset,
    };
    expect(readDepositRoute(bare)).toEqual({
      ...bare,
      minimum: null,
      confirmations: null,
      network: null,
      warning: null,
      arrivalSeconds: null,
    });
    expect(
      readDepositRoute({ ...ROUTE, minimum: 5, confirmations: 0, network: ' ', warning: 7, arrivalSeconds: -1, credits: 'anyone' }),
    ).toEqual({
      ...bare,
      minimum: null,
      confirmations: null,
      network: null,
      warning: null,
      arrivalSeconds: null,
    });
    // Catches: a real exchange whose answer has a wallet sign more than its plain payment.
    expect(readDepositRoute({ ...ROUTE, namesAccount: true })).toEqual(ROUTE);
    expect(readDepositRoute({ ...ROUTE, namesAccount: true }, true)).toEqual({ ...ROUTE, namesAccount: true });
    expect(readDepositRoute(null)).toBeNull();
    expect(readDepositRoute({ ...ROUTE, address: 'nowhere' })).toBeNull();
    expect(readDepositRoute({ ...ROUTE, tokenDecimals: 19 })).toBeNull();
    expect(readDepositRoute({ ...ROUTE, chainId: '84532' })).toBeNull();
    expect(readDepositRoute({ ...ROUTE, asset: ' ' })).toBeNull();
  });

  it('stores and enriches order labels per person, filters history by origin and label, and refuses invalid labels (J-derivatives-04 #1 #2)', async () => {
    const d = door();
    const account = await d.account(owner);
    sim.deposit(account, 'USDC', a('100'), `84532:${'0x'.padEnd(66, '9')}:0`);
    await expect(
      d.prepare(principal, {
        owner,
        signer,
        intent: {
          kind: 'place_order',
          symbol: 'BTC-USDC',
          side: 'buy',
          type: 'limit',
          amount: a('0.001'),
          price: a('40000'),
          timeInForce: 'GTC',
          reduceOnly: false,
          label: 'two words',
          clientOrderKey: 'order:jd04:bad-label',
          builderFee: null,
        },
      }),
    ).rejects.toMatchObject({ code: 'trade.order_label_invalid', status: 400 });

    const prepared = await d.prepare(principal, {
      owner,
      signer,
      intent: {
        kind: 'place_order',
        symbol: 'BTC-USDC',
        side: 'buy',
        type: 'limit',
        amount: a('0.001'),
        price: a('40000'),
        timeInForce: 'GTC',
        reduceOnly: false,
        label: 'grid-7',
        clientOrderKey: 'order:jd04:labelled-1',
        builderFee: null,
      },
    });
    const sig = await sign(prepared.prepared);
    const submitted = await d.submit(principal, prepared.actionKey, sig);
    expect(submitted.outcome).toMatchObject({ definite: true, accepted: true });
    const cloid = prepared.prepared.venueClientOrderId!;

    const open = (await d.openOrders(principal, account)).value.find((o) => o.venueClientOrderId === cloid);
    expect(open).toMatchObject({ origin: 'user', originRef: null, label: 'grid-7' });
    const byId = (await d.orderByClientId(principal, account, cloid)).value;
    expect(byId).toMatchObject({ origin: 'user', originRef: null, label: 'grid-7' });
    expect(await d.orderLabelsOf(principal, owner)).toEqual({
      labels: [{ venueClientOrderId: cloid.toLowerCase(), label: 'grid-7' }],
      types: [{ venueClientOrderId: cloid.toLowerCase(), type: 'limit' }],
    });
    const stranger = {
      ...principal,
      sub: '99999999-9999-4999-8999-999999999999',
      userId: '99999999-9999-4999-8999-999999999999',
    } as Principal;
    expect(await d.orderLabelsOf(stranger, owner)).toEqual({ labels: [], types: [] });
    await expect(d.orderLabelsOf(principal, 'not-a-wallet')).rejects.toMatchObject({ code: 'trade.venue_request_invalid', status: 400 });
    const rec = await d.orderRecord(principal, account, cloid);
    expect(rec).toMatchObject({ venueName: sim.venue.displayName, origin: 'user', originRef: null, label: 'grid-7' });
    const page = await d.orderHistory(principal, account, { label: 'grid-7', origin: 'user' });
    expect(page.venueName).toBe(sim.venue.displayName);
    expect(page.orders.map((r) => r.order.venueClientOrderId)).toEqual([cloid]);
    await expect(d.orderHistory(principal, account, { label: 'bad label' })).rejects.toMatchObject({
      code: 'trade.order_label_invalid',
      status: 400,
    });
  });

  it('reuses orderHistory snapshot for page 1 and cursor pagination within TTL, slices before orderLabels, and invalidates on TTL or submit', async () => {
    let nowMs = TEST_NOW_MS;
    const store = new InMemoryPreparedActionStore();
    const labelCalls: (readonly string[] | undefined)[] = [];
    const origLabels = store.orderLabels.bind(store);
    store.orderLabels = async (userId, acc, ids) => {
      labelCalls.push(ids);
      return origLabels(userId, acc, ids);
    };
    const d = door({ store, now: () => new Date(nowMs) });
    const account = await d.account(owner);
    let reads = 0;
    const orig = sim.orderHistory.bind(sim);
    sim.orderHistory = async (acc) => {
      reads += 1;
      const base = await orig(acc);
      const mk = (i: number) => ({
        placedAt: new Date(Date.parse('2026-12-24T00:00:00.000Z') - i * 1000),
        order: {
          venueOrderId: `v-${i}`,
          venueClientOrderId: `0x${String(i).padStart(32, '0')}`,
          symbol: 'BTC-USDC',
          side: 'buy' as const,
          type: 'limit' as const,
          timeInForce: 'GTC' as const,
          price: a('100000'),
          amount: a('1'),
          filled: a('0'),
          remaining: a('1'),
          averagePrice: null,
          locked: a('0'),
          lockedAsset: 'USDC',
          reduceOnly: false,
          status: 'canceled' as const,
          origin: 'user' as const,
          originRef: null,
          label: null,
        },
      });
      return { ...base, value: Array.from({ length: 25 }, (_, i) => mk(i + 1)) };
    };
    try {
      const p1 = await d.orderHistory(principal, account, { limit: '20' });
      expect(p1.orders).toHaveLength(20);
      expect(p1.next).toBe(`0x${'20'.padStart(32, '0')}`);
      expect(reads).toBe(1);
      expect(labelCalls).toHaveLength(1);
      expect(labelCalls[0]).toHaveLength(20);

      const p1Again = await d.orderHistory(principal, account, { limit: '20' });
      expect(p1Again.orders).toHaveLength(20);
      expect(reads).toBe(1);
      expect(labelCalls).toHaveLength(1);

      const p2 = await d.orderHistory(principal, account, { limit: '20', before: p1.next ?? undefined });
      expect(p2.orders).toHaveLength(5);
      expect(p2.next).toBeNull();
      expect(reads).toBe(1);
      expect(labelCalls).toHaveLength(2);
      expect(labelCalls[1]).toHaveLength(5);

      nowMs += 5_000;
      await d.orderHistory(principal, account, { limit: '20' });
      expect(reads).toBe(2);

      const approval = await d.prepare(principal, {
        owner,
        signer,
        intent: { kind: 'approve_builder_fee', builder: BUILDER.address, maxFeeBps: a('1') },
        actionKey: `approve-builder:${USER}:history-cache-bust`,
      });
      await d.submit(principal, approval.actionKey, await sign(approval.prepared));
      await d.orderHistory(principal, account, { limit: '20' });
      expect(reads).toBe(3);
    } finally {
      sim.orderHistory = orig;
    }
  });

  it('signedWithdrawals queries signed withdrawals directly instead of scanning all user actions via listByPrefix', async () => {
    const store = new InMemoryPreparedActionStore();
    const listByPrefix = vi.spyOn(store, 'listByPrefix');
    const listSignedWithdrawals = vi.spyOn(store, 'listSignedWithdrawals');
    const d = door({ store });
    const account = await d.account(owner);
    expect(await d.signedWithdrawals(principal, account)).toEqual([]);
    expect(listSignedWithdrawals).toHaveBeenCalledWith(USER);
    expect(listByPrefix).not.toHaveBeenCalled();
  });

  it('SqlPreparedActionStore listSignedTriggerOrders and listSignedPlaceOrders strip only typedData in SQL while preserving signature and order fields', async () => {
    const queries: string[] = [];
    const at = new Date(TEST_NOW_MS);
    const venueId = 'test-venue-sim';
    const triggerKey = `protection:${owner}:stop_loss:slim-1`;
    const triggerCloid = venueClientOrderId(venueId, triggerKey);
    const triggerPrepared: PreparedVenueAction = {
      venueId,
      account: { venueId, owner, subAccount: null },
      signer,
      intent: {
        kind: 'place_order',
        symbol: 'BTC-PERP',
        side: 'sell',
        type: 'market',
        amount: a('0.1'),
        price: a('50000'),
        timeInForce: 'IOC',
        reduceOnly: true,
        trigger: { price: a('55000'), source: 'mark', role: 'stop_loss' },
        clientOrderKey: triggerKey,
        builderFee: null,
      },
      nonce: '101',
      venueClientOrderId: triggerCloid,
      typedData: { domain: { chainId: 1 }, message: { huge: 'blob' } },
      digest: '0x1111',
      builderFee: null,
      preparedAt: at,
      expiresAtMs: TEST_NOW_MS + 60_000,
      signedExpiryMs: TEST_NOW_MS + 30_000,
    };
    const placeOrdersPrepared: PreparedVenueAction = {
      venueId,
      account: { venueId, owner, subAccount: null },
      signer,
      intent: {
        kind: 'place_orders',
        actionKey: `order:${owner}:group:slim-1`,
        orders: [
          {
            kind: 'place_order',
            symbol: 'BTC-PERP',
            side: 'buy',
            type: 'limit',
            amount: a('0.1'),
            price: a('60000'),
            timeInForce: 'GTC',
            reduceOnly: false,
            clientOrderKey: `order:${owner}:group:slim-1:entry`,
            builderFee: null,
          },
          {
            kind: 'place_order',
            symbol: 'BTC-PERP',
            side: 'sell',
            type: 'market',
            amount: a('0.1'),
            price: a('50000'),
            timeInForce: 'IOC',
            reduceOnly: true,
            trigger: { price: a('55000'), source: 'mark', role: 'stop_loss' },
            clientOrderKey: `order:${owner}:group:slim-1:stop_loss`,
            builderFee: null,
          },
        ],
      },
      nonce: '102',
      venueClientOrderId: null,
      typedData: { domain: { chainId: 1 }, message: { huge: 'group-blob' } },
      digest: '0x2222',
      builderFee: null,
      preparedAt: at,
      expiresAtMs: TEST_NOW_MS + 60_000,
    };

    const stripFromWire = (p: PreparedVenueAction) => {
      const encoded = encodeVenueWire(p);
      if (encoded !== null && typeof encoded === 'object' && !Array.isArray(encoded)) {
        return Object.fromEntries(Object.entries(encoded).filter(([key]) => key !== 'typedData'));
      }
      return encoded;
    };

    const sig = { digest: '0x1111', signature: '0xsig', signedBy: owner };
    const outcome = { definite: true, accepted: true, venueRef: 'v-1', order: null, asOf: at };
    const fakeSql = Object.assign(async (strings: TemplateStringsArray) => {
      const text = strings.join('?');
      queries.push(text);
      if (text.includes("kind = 'place_order'")) {
        return [
          {
            user_id: USER,
            business_key: triggerKey,
            created_at: at,
            prepared: stripFromWire(triggerPrepared),
            signature: encodeVenueWire(sig),
            last_outcome: encodeVenueWire(outcome),
          },
        ];
      }
      return [
        {
          user_id: USER,
          business_key: `order:${owner}:group:slim-1`,
          created_at: at,
          prepared: stripFromWire(placeOrdersPrepared),
          signature: encodeVenueWire({ ...sig, digest: '0x2222' }),
          last_outcome: encodeVenueWire(outcome),
        },
      ];
    }, partial<Sql>({}));

    const sqlStore = new SqlPreparedActionStore(fakeSql);
    const triggers = await sqlStore.listSignedTriggerOrders(USER, { venueId, owner }, 10);
    const groups = await sqlStore.listSignedPlaceOrders(USER, { venueId, owner }, 10);

    expect(queries).toHaveLength(2);
    for (const q of queries) {
      expect(q).toContain("prepared - 'typedData' AS prepared");
      expect(q).toContain('signature');
      expect(q).toContain('last_outcome');
    }
    expect(triggers).toHaveLength(1);
    expect(triggers[0]?.prepared.typedData).toBeUndefined();
    expect(triggers[0]?.signature).toEqual(sig);
    expect(triggers[0]?.lastOutcome).toMatchObject({ definite: true, accepted: true, venueRef: 'v-1' });
    expect(triggers[0]?.prepared).toMatchObject({
      venueId,
      account: { venueId, owner, subAccount: null },
      signer,
      nonce: '101',
      venueClientOrderId: triggerCloid,
      expiresAtMs: TEST_NOW_MS + 60_000,
      signedExpiryMs: TEST_NOW_MS + 30_000,
    });
    expect(groups).toHaveLength(1);
    expect(groups[0]?.prepared.typedData).toBeUndefined();
    expect(groups[0]?.signature).toMatchObject({ signedBy: owner });
    expect(groups[0]?.prepared.intent.kind).toBe('place_orders');
  });

  // Catches: stale exits following a wallet into a different practice account, or a moved stop lost when history is incomplete.
  it('reads many finished practice exits together and verifies unresolved ids against the same account', async () => {
    const venueId = sim.venue.id;
    const account = { venueId, owner, subAccount: null };
    const asOf = new Date(TEST_NOW_MS);
    let generation = '1';
    const final = new Map<string, UserVenueOrder>();
    const rows = Array.from({ length: 40 }, (_, i) => {
      const actionKey = `order:${owner}:bracket:${i}`;
      const entry = partial<PlaceUserOrderIntent>({ kind: 'place_order', symbol: 'BTC-PERP', clientOrderKey: actionKey + ':entry' });
      const exit = {
        ...entry,
        clientOrderKey: actionKey + ':stop_loss',
        parentClientOrderKey: entry.clientOrderKey,
        trigger: { price: a('55000'), source: 'mark', role: 'stop_loss' } as const,
      };
      for (const leg of [entry, exit]) {
        const id = venueClientOrderId(venueId, leg.clientOrderKey);
        final.set(
          id,
          partial<UserVenueOrder>({ venueClientOrderId: id, symbol: leg.symbol, status: leg === entry ? 'filled' : 'canceled' }),
        );
      }
      const prepared = partial<PreparedVenueAction>({
        venueId,
        account,
        intent: { kind: 'place_orders', actionKey, orders: [entry, exit] },
      });
      return partial<StoredVenueAction>({ createdAt: asOf, prepared, lastOutcome: null });
    });
    const store = partial<PreparedActionStore>({ listSignedPlaceOrders: async () => rows, listSignedTriggerOrders: async () => [] });
    const snapshot = <T>(value: T) => ({ venueId, account: generation, value, asOf });
    const ids = [...final.keys()];
    const singles = vi.fn(async (_account: typeof account, id: string) => snapshot(final.get(id) ?? null));
    const history = vi.fn(async () => {
      const records = [...final.values()].map((order) => ({ placedAt: asOf, order }));
      // The stop moved after signing. The venue now reports the updated trigger.
      records[73] = {
        placedAt: asOf,
        order: {
          ...records[73]!.order,
          trigger: { price: a('57000'), source: 'mark', role: 'stop_loss', state: 'waiting', triggeredAt: null, failure: null },
        },
      };
      // The last exit is missing, the preceding exit is ambiguous, and one hasn't finished in history.
      records.pop();
      records.push(records[77]!);
      records[75] = { placedAt: asOf, order: { ...records[75]!.order, status: 'open' } };
      return snapshot(records);
    });
    const d = door({
      store,
      connect: async () =>
        partial<ConnectedUserVenue>({
          venue: { ...sim.venue, practice: true },
          openOrders: async () => snapshot([]),
          orderHistory: history,
          orderByClientId: async (_a, id) => singles(account, id),
        }),
    });
    const list = () => d.venueProtectionOrders(principal, account);
    const first = await list();
    expect(first.map((v) => v.order?.status)).toEqual(Array(40).fill('canceled'));
    expect(first[36]?.order?.trigger?.price).toEqual(a('57000'));
    expect(history).toHaveBeenCalledTimes(1);
    expect(singles.mock.calls.length).toBeLessThan(40);
    for (const index of [75, 77, 79]) expect(singles).toHaveBeenCalledWith(account, ids[index]);
    singles.mockClear();
    expect(await list()).toEqual(first);
    expect(history).toHaveBeenCalledTimes(1);
    expect(singles).not.toHaveBeenCalled();
    generation = '2';
    history.mockImplementationOnce(async () => ({ ...snapshot([]), account: '1' }));
    await expect(list()).rejects.toMatchObject({ refusal: { code: 'venue_down' } });
    generation = '3';
    final.clear();
    history.mockRejectedValueOnce(new Error('history unavailable'));
    singles.mockClear();
    expect(await list()).toEqual([]);
    expect(singles).toHaveBeenCalledTimes(40);
  });

  // Catches: every stop a person ever set on a copy they have left being asked for again at each look, more with every copy.
  it('asks an account once for the orders of a copy it replaced, and again when that copy is back', async () => {
    const venueId = sim.venue.id;
    const account = { venueId, owner, subAccount: null };
    const now = new Date(TEST_NOW_MS);
    const signed = { digest: '0xdigest', signature: '0xsig', signedBy: owner };
    const sentAt = new Date(TEST_NOW_MS - 600_000);
    let standing = '1';
    const held = new Map<string, UserVenueOrder>();
    const taken = (order: UserVenueOrder) => ({ definite: true, accepted: true, venueRef: null, order, asOf: sentAt }) as const;
    const orderOf = (key: string, status: UserVenueOrder['status']) => {
      const id = venueClientOrderId(venueId, key);
      const order = partial<UserVenueOrder>({ venueClientOrderId: id, symbol: 'BTC-PERP', status });
      held.set(id, partial<UserVenueOrder>({ ...order, status: status === 'open' ? 'canceled' : status }));
      return order;
    };
    const stop = partial<PlaceUserOrderIntent>({
      kind: 'place_order',
      symbol: 'BTC-PERP',
      trigger: { price: a('55000'), source: 'mark', role: 'stop_loss' },
    });
    const single = Array.from({ length: 5 }, (_, i) => {
      const clientOrderKey = `protection:${owner.toLowerCase()}:stop_loss:${i}`;
      return partial<StoredVenueAction>({
        businessKey: clientOrderKey,
        createdAt: sentAt,
        signature: signed,
        prepared: partial<PreparedVenueAction>({
          venueId,
          account,
          intent: { ...stop, clientOrderKey },
          venueClientOrderId: venueClientOrderId(venueId, clientOrderKey),
        }),
        lastOutcome: taken(orderOf(clientOrderKey, 'open')),
      });
    });
    const grouped = Array.from({ length: 5 }, (_, i) => {
      const actionKey = `order:${owner}:left:${i}`;
      const entry = partial<PlaceUserOrderIntent>({ kind: 'place_order', symbol: 'BTC-PERP', clientOrderKey: `${actionKey}:entry` });
      const exit = { ...stop, clientOrderKey: `${actionKey}:stop_loss`, parentClientOrderKey: entry.clientOrderKey };
      const legs = [taken(orderOf(entry.clientOrderKey, 'filled')), taken(orderOf(exit.clientOrderKey, 'open'))];
      return partial<StoredVenueAction>({
        businessKey: actionKey,
        createdAt: sentAt,
        signature: signed,
        prepared: partial<PreparedVenueAction>({ venueId, account, intent: { kind: 'place_orders', actionKey, orders: [entry, exit] } }),
        lastOutcome: { definite: true, accepted: true, venueRef: null, order: null, legs, asOf: sentAt },
      });
    });
    const answer = <T>(value: T) => ({ venueId, account: standing, value, asOf: now });
    const asked = vi.fn((id: string) => answer(standing === '1' ? (held.get(id) ?? null) : null));
    const d = door({
      store: partial<PreparedActionStore>({ listSignedPlaceOrders: async () => grouped, listSignedTriggerOrders: async () => single }),
      now: () => now,
      connect: async () =>
        partial<ConnectedUserVenue>({
          venue: { ...sim.venue, practice: true },
          openOrders: async () => answer([]),
          orderByClientId: async (_account, id) => asked(id),
        }),
    });
    const list = async () => (await d.venueProtectionOrders(principal, account)).map((o) => o.order?.status);

    standing = '2';
    const onTheCopy = await list();
    expect(asked).toHaveBeenCalledTimes(10);
    expect(await list()).toEqual(onTheCopy);
    expect(asked).toHaveBeenCalledTimes(10);

    standing = '1';
    expect(await list()).toEqual(Array(10).fill('canceled'));
    expect(asked).toHaveBeenCalledTimes(20);
  });

  it('refreshes finishedOrders recency on get so active orders survive true LRU eviction ahead of colder entries', async () => {
    const venueId = sim.venue.id;
    const at = new Date(TEST_NOW_MS);
    const byIdCalls = new Map<string, number>();
    const rows = new Map<string, Awaited<ReturnType<PreparedActionStore['find']>>>();

    const makeFinalOrder = (cloid: string, idx: number): UserVenueOrder => ({
      venueOrderId: `v-lru-${idx}`,
      venueClientOrderId: cloid,
      symbol: 'BTC-USDC',
      side: 'buy',
      type: 'limit',
      timeInForce: 'GTC',
      price: a('40000'),
      amount: a('0.01'),
      filled: a('0.01'),
      remaining: ZERO,
      averagePrice: a('40000'),
      locked: ZERO,
      lockedAsset: 'USDC',
      reduceOnly: false,
      status: 'filled',
      origin: 'user',
      originRef: null,
      label: null,
    });

    const store = partial<PreparedActionStore>({
      find: async (userId, businessKey) => rows.get(`${userId}\u0000${businessKey}`) ?? null,
      recordOutcome: async () => ({ outcome: { definite: false, reason: 'timeout' }, recorded: false, claimCleared: false }),
    });

    const d = door({
      store,
      connect: async () => {
        const inner = await HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 });
        return Object.assign(Object.create(inner), {
          orderByClientId: async (_account: Parameters<typeof inner.orderByClientId>[0], cloid: string) => {
            const id = cloid.toLowerCase();
            byIdCalls.set(id, (byIdCalls.get(id) ?? 0) + 1);
            return { venueId: inner.venue.id, value: makeFinalOrder(id, 0), asOf: at };
          },
        });
      },
    });

    const seedSigned = (idx: number, withFinalOutcome: boolean) => {
      const actionKey = `order:lru:${idx}`;
      const cloid = `0x${idx.toString(16).padStart(32, '0')}`;
      const prepared: PreparedVenueAction = {
        venueId,
        account: { venueId, owner, subAccount: null },
        signer,
        intent: {
          kind: 'place_order',
          symbol: 'BTC-USDC',
          side: 'buy',
          type: 'limit',
          amount: a('0.01'),
          price: a('40000'),
          timeInForce: 'GTC',
          reduceOnly: false,
          clientOrderKey: actionKey,
          builderFee: null,
        },
        nonce: String(idx + 1),
        venueClientOrderId: cloid,
        typedData: {},
        digest: `0x${String(idx + 1).padStart(64, '0')}`,
        builderFee: null,
        preparedAt: at,
      };
      const ord = makeFinalOrder(cloid, idx);
      rows.set(`${USER}\u0000${actionKey}`, {
        userId: USER,
        businessKey: actionKey,
        createdAt: at,
        prepared,
        signature: { digest: prepared.digest, signature: '0xsig', signedBy: owner },
        lastOutcome: withFinalOutcome ? { definite: true, accepted: true, venueRef: ord.venueOrderId, order: ord, asOf: at } : null,
      });
      return { actionKey, cloid };
    };

    const hot = seedSigned(0, false);
    const cold = seedSigned(1, false);

    // Cache hot then cold in finishedOrders (without recording final outcome in store so eviction forces a venue read).
    await d.orderByKey(principal, hot.actionKey);
    await d.orderByKey(principal, cold.actionKey);
    expect(byIdCalls.get(hot.cloid)).toBe(1);
    expect(byIdCalls.get(cold.cloid)).toBe(1);

    // Touch hot again: hits finishedOrders (0 new venue calls) and refreshes hot ahead of cold.
    await d.orderByKey(principal, hot.actionKey);
    expect(byIdCalls.get(hot.cloid)).toBe(1);

    // Insert 19,999 more final entries to reach capacity + 1 (20,001 total -> 1 evicted).
    for (let i = 2; i <= 20_000; i += 1) {
      const extra = seedSigned(i, true);
      await d.orderByKey(principal, extra.actionKey);
    }

    byIdCalls.clear();
    await d.orderByKey(principal, hot.actionKey);
    await d.orderByKey(principal, cold.actionKey);

    expect(byIdCalls.get(hot.cloid) ?? 0).toBe(0);
    expect(byIdCalls.get(cold.cloid) ?? 0).toBe(1);
  });

  it('keeps 100 concurrent users warm in orderHistory (cap 256), sweeps >5s expired entries on insert, and evicts LRU above 256', async () => {
    let nowMs = TEST_NOW_MS;
    const store = new InMemoryPreparedActionStore();
    const venueId = sim.venue.id;
    let reads = 0;
    const d = door({
      store,
      now: () => new Date(nowMs),
      connect: async () => {
        const inner = await HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 });
        return Object.assign(Object.create(inner), {
          orderHistory: async () => {
            reads += 1;
            return { venueId, value: [], asOf: new Date(nowMs) };
          },
        });
      },
    });
    const account = { venueId, owner, subAccount: null };
    const userAt = (i: number): Principal => ({
      ...principal,
      sub: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
      userId: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
    });
    for (let i = 0; i < 100; i += 1) await d.orderHistory(userAt(i), account, { limit: '20' });
    expect(reads).toBe(100);
    for (let i = 0; i < 100; i += 1) await d.orderHistory(userAt(i), account, { limit: '20' });
    expect(reads).toBe(100);

    // Expire the first 100 entries and trigger sweep on insert of user 100.
    nowMs += 5_000;
    await d.orderHistory(userAt(100), account, { limit: '20' });
    expect(reads).toBe(101);

    // Fill 255 more fresh users (total 256: users 100..355), touch user 100 to refresh LRU, then add user 356 -> evicts user 101, keeps user 100.
    for (let i = 101; i < 356; i += 1) await d.orderHistory(userAt(i), account, { limit: '20' });
    expect(reads).toBe(356);
    await d.orderHistory(userAt(100), account, { limit: '20' });
    expect(reads).toBe(356);
    await d.orderHistory(userAt(356), account, { limit: '20' });
    expect(reads).toBe(357);

    await d.orderHistory(userAt(100), account, { limit: '20' });
    expect(reads).toBe(357);
    await d.orderHistory(userAt(101), account, { limit: '20' });
    expect(reads).toBe(358);
  });

  it('caches only positive orderLabels for warm 0-query openOrders/orderHistory polls, never caches misses, and isolates users/owners/subAccounts', async () => {
    let nowMs = TEST_NOW_MS;
    const store = new InMemoryPreparedActionStore();
    const labelCalls: (readonly string[] | undefined)[] = [];
    const origLabels = store.orderLabels.bind(store);
    store.orderLabels = async (userId, acc, ids) => {
      labelCalls.push(ids);
      return origLabels(userId, acc, ids);
    };
    const venueId = sim.venue.id;
    const at = new Date(TEST_NOW_MS);
    const otherOwner = '0x00000000000000000000000000000000000000bb';
    const subA = '0x00000000000000000000000000000000000000s1'.replace('s', 'a');
    let resting: UserVenueOrder[] = [];

    const makeOrder = (cloid: string, type: UserVenueOrder['type'] = 'limit'): UserVenueOrder => ({
      venueOrderId: `v-${cloid.slice(2, 10)}`,
      venueClientOrderId: cloid,
      symbol: 'BTC-USDC',
      side: 'buy',
      type,
      timeInForce: 'GTC',
      price: a('40000'),
      amount: a('0.01'),
      filled: ZERO,
      remaining: a('0.01'),
      averagePrice: null,
      locked: a('400'),
      lockedAsset: 'USDC',
      reduceOnly: false,
      status: 'open',
      origin: 'user',
      originRef: null,
      label: null,
    });

    const d = door({
      store,
      now: () => new Date(nowMs),
      connect: async () => {
        const inner = await HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 });
        return Object.assign(Object.create(inner), {
          openOrders: async () => ({ venueId, value: resting, asOf: new Date(nowMs) }),
          orderHistory: async () => ({
            venueId,
            value: resting.map((o) => ({ placedAt: at, order: o })),
            asOf: new Date(nowMs),
          }),
        });
      },
    });

    const signOrder = async (opts: {
      readonly userId: string;
      readonly acctOwner: string;
      readonly subAccount: string | null;
      readonly businessKey?: string;
      readonly keyName: string;
      readonly label: string | null;
      readonly type?: UserVenueOrder['type'];
    }) => {
      const cloid = venueClientOrderId(venueId, opts.keyName);
      const bKey = opts.businessKey ?? opts.keyName;
      const prepared: PreparedVenueAction = {
        venueId,
        account: { venueId, owner: opts.acctOwner, subAccount: opts.subAccount },
        signer: { role: 'owner', address: opts.acctOwner },
        intent: {
          kind: 'place_order',
          symbol: 'BTC-USDC',
          side: 'buy',
          type: opts.type ?? 'limit',
          amount: a('0.01'),
          price: a('40000'),
          timeInForce: 'GTC',
          reduceOnly: false,
          ...(opts.label === null ? {} : { label: opts.label }),
          clientOrderKey: opts.keyName,
          builderFee: null,
        },
        nonce: String(Math.floor(Math.random() * 1_000_000)),
        venueClientOrderId: cloid,
        typedData: {},
        digest: `0x${bKey.length.toString(16).padStart(64, 'a')}`,
        builderFee: null,
        preparedAt: at,
      };
      await store.insertOnce(opts.userId, bKey, prepared, at);
      await store.signOnce(opts.userId, bKey, { digest: prepared.digest, signature: '0xsig', signedBy: opts.acctOwner }, at);
      return cloid;
    };

    const mainAccount = { venueId, owner, subAccount: null };
    const labelledId = await signOrder({ userId: USER, acctOwner: owner, subAccount: null, keyName: 'order:lbl:1', label: 'grid-7' });
    const unlabelledId = await signOrder({
      userId: USER,
      acctOwner: owner,
      subAccount: null,
      keyName: 'order:lbl:2',
      label: null,
      type: 'market',
    });
    const lateKey = 'order:lbl:late';
    const lateId = venueClientOrderId(venueId, lateKey);

    resting = [makeOrder(labelledId), makeOrder(unlabelledId)];
    const firstOpen = await d.openOrders(principal, mainAccount);
    expect(firstOpen.value.map((o) => [o.venueClientOrderId, o.label, o.type])).toEqual([
      [labelledId, 'grid-7', 'limit'],
      [unlabelledId, null, 'market'],
    ]);
    expect(labelCalls).toHaveLength(1);

    // Second warm poll: all positive ids cached -> 0 store.orderLabels calls!
    const secondOpen = await d.openOrders(principal, mainAccount);
    expect(secondOpen.value.map((o) => [o.venueClientOrderId, o.label, o.type])).toEqual([
      [labelledId, 'grid-7', 'limit'],
      [unlabelledId, null, 'market'],
    ]);
    expect(labelCalls).toHaveLength(1);

    // Add an unsigned/unknown order: queries ONLY the uncached id, never caches the miss.
    resting = [makeOrder(labelledId), makeOrder(unlabelledId), makeOrder(lateId)];
    const missPoll1 = await d.openOrders(principal, mainAccount);
    expect(missPoll1.value.find((o) => o.venueClientOrderId === lateId)?.label).toBeNull();
    expect(labelCalls).toHaveLength(2);
    expect(labelCalls[1]).toEqual([lateId.toLowerCase()]);

    // Repeated poll still queries only the uncached miss.
    await d.openOrders(principal, mainAccount);
    expect(labelCalls).toHaveLength(3);
    expect(labelCalls[2]).toEqual([lateId.toLowerCase()]);

    // Once signed, the next poll picks up the new label and caches it positively.
    await signOrder({ userId: USER, acctOwner: owner, subAccount: null, keyName: lateKey, label: 'late-7' });
    const afterSign = await d.openOrders(principal, mainAccount);
    expect(afterSign.value.find((o) => o.venueClientOrderId === lateId)?.label).toBe('late-7');
    expect(labelCalls).toHaveLength(4);
    await d.openOrders(principal, mainAccount);
    expect(labelCalls).toHaveLength(4);

    // orderHistory reuses positive labels even after 5s snapshot TTL expiry with 0 PG queries.
    const hist1 = await d.orderHistory(principal, mainAccount, { limit: '20' });
    expect(hist1.orders.find((r) => r.order.venueClientOrderId === labelledId)?.order.label).toBe('grid-7');
    expect(labelCalls).toHaveLength(4);
    nowMs += 5_000;
    const hist2 = await d.orderHistory(principal, mainAccount, { limit: '20' });
    expect(hist2.orders.find((r) => r.order.venueClientOrderId === lateId)?.order.label).toBe('late-7');
    expect(labelCalls).toHaveLength(4);

    // Strict isolation across userId, owner, and subAccount.
    const stranger: Principal = {
      ...principal,
      sub: '99999999-9999-4999-8999-999999999991',
      userId: '99999999-9999-4999-8999-999999999991',
    };
    const strangerOpen = await d.openOrders(stranger, mainAccount);
    expect(strangerOpen.value.find((o) => o.venueClientOrderId === labelledId)?.label).toBeNull();

    await signOrder({
      userId: USER,
      acctOwner: owner,
      subAccount: subA,
      businessKey: 'order:lbl:sub-1',
      keyName: 'order:lbl:1',
      label: 'sub-label',
    });
    const subOpen = await d.openOrders(principal, { venueId, owner, subAccount: subA });
    expect(subOpen.value.find((o) => o.venueClientOrderId === labelledId)?.label).toBe('sub-label');

    const otherOwnerOpen = await d.openOrders(principal, { venueId, owner: otherOwner, subAccount: null });
    expect(otherOwnerOpen.value.find((o) => o.venueClientOrderId === labelledId)?.label).toBeNull();
  });
});
