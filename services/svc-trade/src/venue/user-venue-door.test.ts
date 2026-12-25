import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it, vi, afterEach, beforeEach } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import { StepUpCheckError } from '@intafaced/contracts/step-up-check';
import type { StepUpCheck, StepUpCheckRequest } from '@intafaced/contracts';
import { parseAmount } from '@intafaced/ledger-client/money';
import { VenueRefusalError, type PlaceUserOrderIntent, type PreparedVenueAction, type VenueIntent } from '@intafaced/venue-contracts';
import { startTestVenueServer, type TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import { HttpUserVenue, readDepositRoute, readWalletReads } from './http-user-venue.js';
import { listedTestStore, type MemoryVenueListingStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
import { InMemoryPreparedActionStore, type PreparedActionStore } from './prepared-action-store.js';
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
  const door = (opts: { store?: PreparedActionStore; now?: () => Date } = {}) =>
    new UserVenueDoor({
      connect: () => HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 }),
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
});
