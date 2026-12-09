import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import { StepUpCheckError, type StepUpCheck, type StepUpCheckRequest } from '@intafaced/contracts';
import { parseAmount } from '@intafaced/ledger-client/money';
import { type PlaceUserOrderIntent, type PreparedVenueAction, type VenueIntent } from '@intafaced/venue-contracts';
import { creditDepositLogs, startTestVenueServer, type TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import { HttpUserVenue } from './http-user-venue.js';
import { listedTestStore, type MemoryVenueListingStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
import { InMemoryPreparedActionStore, type PreparedActionStore } from './prepared-action-store.js';
import { UserVenueDoor, type BuilderFeeValue } from './user-venue-door.js';

const a = parseAmount;
const USER = '11111111-1111-4111-8111-1111111111a1';
const principal = {
  sub: USER,
  userId: USER,
  sid: '33333333-3333-4333-8333-3333333333a3',
  scopes: ['trade:read', 'trade:write'],
  tier: 'basic',
  mfa: false,
  expiresAt: new Date(Date.now() + 600_000),
} as Principal;

/** A TEST wallet with a fixed key, so every run signs the same bytes. */
const key = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade venue door')));
const owner = key.address.toLowerCase();
const signer = { role: 'owner' as const, address: owner };
async function sign(prepared: PreparedVenueAction) {
  const t = prepared.typedData as TestVenueTypedData;
  const signature = await key.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
  return { digest: prepared.digest, signature, signedBy: owner };
}

const BUILDER: BuilderFeeValue = { address: '0x00000000000000000000000000000000000000b1', feeBps: a('1') };

/** A step-up that records what it was asked and answers as told. */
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
      now: opts.now ?? (() => new Date()),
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

  it('an order below the trading level is refused tier.insufficient before anything is stored; a cancel and a withdrawal stay open (J-cex-spot-01 #3)', async () => {
    const { d, store, connects } = door();
    const unverified = { ...principal, tier: 'none' } as Principal;
    await expect(d.prepare(unverified, { owner, signer, intent: order(7) })).rejects.toMatchObject({ code: 'tier.insufficient' });
    expect(await store.find(USER, order(7).clientOrderKey)).toBeNull();
    expect(connects()).toBe(0);
    // A cancel only takes risk off the venue, so a held account can still make one.
    const cancel = await d.prepare(unverified, {
      owner,
      signer,
      intent: { kind: 'cancel_order', symbol: 'BTC-USDC', clientOrderKey: order(7).clientOrderKey } as VenueIntent,
    });
    expect(cancel.actionKey).toBeTruthy();
    // The same order at the trading level is prepared.
    expect((await d.prepare(principal, { owner, signer, intent: order(7) })).actionKey).toBe(order(7).clientOrderKey);
    // The trading checks' clear (`trd`, no approved level) opens a venue order too (OWNER 258 (4)).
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
    // The venue's published terms (J-dex-protocol-05 #1).
    minimum: '5',
    confirmations: 3,
    network: 'TEST chain',
    // The venue's own warning for any other chain (J-wallet-24 #1).
    warning: 'TEST: send only TEST USDC on TEST chain.',
  };
  let server: http.Server;
  let sim: TestVenueSimulator;
  let url: string;
  beforeAll(async () => {
    ({ server, sim, url } = await startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', chainId: 84532, deposit: ROUTE }));
  });
  afterAll(async () => closeServer(server));
  const door = () =>
    new UserVenueDoor({
      connect: () => HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 }),
      appEnv: 'test',
      store: new InMemoryPreparedActionStore(),
      stepUp: stepUp('approve').check,
      builder: BUILDER,
      slippageCapBps: null,
      closeSlippageBps: 1000,
      listings: new StoreVenueRoutingGate(listedTestStore(['BTC-USDC', 'BTC-PERP'])),
      now: () => new Date(),
    });

  it('the deposits the venue has seen read back over HTTP: confirming, credited, or below the minimum (J-dex-protocol-05 #2)', async () => {
    const d = door();
    const venue = await d.venue();
    const account = await d.account(owner);
    expect(venue.deposits).toBeDefined();
    creditDepositLogs(
      sim,
      ROUTE,
      [{ transactionHash: `0x${'a'.repeat(64)}`, logIndex: 0, from: owner, to: ROUTE.address, value: 25_000_000n, blockNumber: 9n }],
      9n,
    );
    creditDepositLogs(
      sim,
      ROUTE,
      [{ transactionHash: `0x${'b'.repeat(64)}`, logIndex: 0, from: owner, to: ROUTE.address, value: 1_000_000n, blockNumber: 9n }],
      9n,
    );
    const read = await venue.deposits!(account);
    expect(read.value.map((x) => [x.txHash, x.amount, x.status, x.confirmations, x.required, x.reason])).toEqual([
      [`0x${'b'.repeat(64)}`, a('1'), 'not_credited', 1, 3, 'below_minimum'],
      [`0x${'a'.repeat(64)}`, a('25'), 'confirming', 1, 3, null],
    ]);
    expect(read.value[0]!.seenAt).toBeInstanceOf(Date);
  });

  it('stores and enriches order labels per person, filters history by origin and label, and refuses invalid labels (J-derivatives-04 #1 #2)', async () => {
    const d = door();
    const account = await d.account(owner);
    sim.deposit(account, 'USDC', a('100'), `84532:${'0x'.padEnd(66, '9')}:0`);
    // An invalid label is refused before anything is prepared or stored.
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

    // A valid labelled order is stored, signed and enriched on openOrders, orderHistory, orderByClientId and orderRecord.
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
    // The labels alone, from our record (a browser reading its own orders from the venue adds them): only this
    // person's own; another person asking for the same wallet gets none.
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

  it('reuses the cached market list across marketBook and marketTrades instead of re-fetching /markets every call (#12448)', async () => {
    let marketReads = 0;
    const countingSim = new Proxy(sim, {
      get(target, key) {
        if (key === 'markets') {
          return (...args: Parameters<TestVenueSimulator['markets']>) => {
            marketReads += 1;
            return target.markets(...args);
          };
        }
        const value: unknown = Reflect.get(target, key, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    const d = new UserVenueDoor({
      connect: async () => Object.assign(countingSim, { chainId: 84532, depositRoute: null, walletReads: null }),
      appEnv: 'test',
      store: new InMemoryPreparedActionStore(),
      stepUp: stepUp('approve').check,
      builder: BUILDER,
      slippageCapBps: null,
      closeSlippageBps: 1000,
      now: () => new Date(Date.UTC(2026, 11, 2, 4, 0, 0)),
      listings: new StoreVenueRoutingGate(listedTestStore(['BTC-USDC'])),
    });
    for (let i = 0; i < 5; i += 1) {
      await d.marketBook('BTC-USDC', 5);
      await d.marketTrades('BTC-USDC', 10);
    }
    expect(marketReads).toBe(1);
    await expect(d.marketBook('UNLISTED-USDC', 5)).rejects.toMatchObject({ refusal: { code: 'not_offered' } });
    expect(marketReads).toBe(1);
  });
});
