import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it, afterEach, beforeEach, vi } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import type { StepUpCheck } from '@intafaced/contracts';
import { parseAmount } from '@intafaced/ledger-client/money';
import type { PlaceUserOrderIntent, PreparedVenueAction } from '@intafaced/venue-contracts';
import { startTestVenueServer, type TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import { parseBuilderFees } from './builder-fee-versions.js';
import { FixedFeeSaver } from './fee-saver-client.js';
import { HttpUserVenue } from './http-user-venue.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
import { UserVenueDoor, type BuilderFeeDiscounts, type BuilderFeeValue } from './user-venue-door.js';
const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const a = parseAmount;
const USER = '11111111-1111-4111-8111-1111111111c9';
const principal = {
  sub: USER,
  userId: USER,
  sid: '33333333-3333-4333-8333-3333333333c9',
  scopes: ['trade:read', 'trade:write'],
  tier: 'basic',
  mfa: false,
  expiresAt: new Date(TEST_NOW_MS + 600_000),
} as Principal;
const key = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade fee discount')));
const owner = key.address.toLowerCase();
const signer = { role: 'owner' as const, address: owner };
const BUILDER: BuilderFeeValue = { address: '0x00000000000000000000000000000000000000b1', feeBps: a('0.5') };
const COUPON = { voucherId: 'vch_test_fee_saver', code: 'TEST-SAVER', discountBps: 5000 };
const allowAll: StepUpCheck = {
  async require() {
    return { stepUpEventId: 'test', consumedAt: null, replayed: false };
  },
};

async function sign(prepared: PreparedVenueAction) {
  const t = prepared.typedData as TestVenueTypedData;
  const signature = await key.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
  return { digest: prepared.digest, signature, signedBy: owner };
}

describe('UserVenueDoor: our builder fee at the winning discount (J-campaigns-09 #2 #3)', () => {
  let server: http.Server;
  let sim: TestVenueSimulator;
  let url: string;
  let n = 0;

  beforeAll(async () => {
    ({ server, sim, url } = await startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', chainId: 84532 }));
    const { seedTestVenue } = await import('@intafaced/venue-sim');
    await seedTestVenue(sim);
    sim.deposit({ venueId: sim.venue.id, owner, subAccount: null }, 'USDC', a('200000'), 'deposit:test:fee-discount');
    sim.deposit({ venueId: sim.venue.id, owner, subAccount: null }, 'BTC', a('1'), 'deposit:test:fee-discount-btc');
    const d = door({ rankBps: async () => 0, coupons: null });
    const approve = await d.prepare(principal, {
      owner,
      signer,
      intent: { kind: 'approve_builder_fee', builder: BUILDER.address, maxFeeBps: a('0.5') },
      actionKey: `approve-builder:${USER}:fee-discount`,
    });
    await d.submit(principal, approve.actionKey, await sign(approve.prepared));
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  function door(feeDiscounts: BuilderFeeDiscounts | undefined, store = new InMemoryPreparedActionStore()) {
    return new UserVenueDoor({
      connect: () => HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 }),
      appEnv: 'test',
      store,
      stepUp: allowAll,
      builder: BUILDER,
      slippageCapBps: null,
      closeSlippageBps: 1000,
      now: () => new Date(TEST_NOW_MS),
      listings: new StoreVenueRoutingGate(listedTestStore(['BTC-USDC', 'BTC-PERP'])),
      ...(feeDiscounts ? { feeDiscounts } : {}),
    });
  }
  const sell = (over: Partial<PlaceUserOrderIntent> = {}): PlaceUserOrderIntent => ({
    kind: 'place_order',
    symbol: 'BTC-USDC',
    side: 'sell',
    type: 'limit',
    amount: a('0.001'),
    price: a('90000'),
    timeInForce: 'GTC',
    reduceOnly: false,
    clientOrderKey: `order:${USER}:fee-discount:${++n}`,
    builderFee: null,
    ...over,
  });

  it('#10657: a version with a perp rate and a spot rate prices a perp order and a spot sell each at its own', async () => {
    const book = parseBuilderFees({
      [sim.venue.id]: { defaultGroup: 'spot', kindGroups: { perpetual: 'perps' }, groups: { spot: '0.4', perps: '0.3' } },
    });
    const d = new UserVenueDoor({
      connect: () => HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 }),
      appEnv: 'test',
      store: new InMemoryPreparedActionStore(),
      stepUp: allowAll,
      builder: BUILDER,
      builderFeesAt: async () => book,
      slippageCapBps: null,
      closeSlippageBps: 1000,
      now: () => new Date(TEST_NOW_MS),
      listings: new StoreVenueRoutingGate(listedTestStore(['BTC-USDC', 'BTC-PERP'])),
    });
    expect(await d.builderFeeFor('BTC-PERP', 'buy')).toEqual({ carries: true, feeBps: a('0.3') });
    expect(await d.builderFeeFor('BTC-PERP', 'sell')).toEqual({ carries: true, feeBps: a('0.3') });
    expect(await d.builderFeeFor('BTC-USDC', 'sell')).toEqual({ carries: true, feeBps: a('0.4') });
    expect(await d.builderFeeFor('BTC-USDC', 'buy')).toEqual({ carries: false });
    const sellPreview = await d.preview(principal, owner, sell());
    expect(sellPreview.value.builderFeeBps).toBe(a('0.4'));
    const buyPreview = await d.preview(principal, owner, sell({ side: 'buy', price: a('50000') }));
    expect(buyPreview.value.builderFeeBps).toBeNull();
    const prepared = await d.prepare(principal, { owner, signer, intent: sell() });
    expect(prepared.prepared.builderFee).toEqual({ builder: BUILDER.address, feeBps: a('0.4') });
  });

  // Catches: a replay that charges another part of ours than the order the person would send, by market, rank or desk.
  it('says what the next perpetual order carries, in every market, as that order is prepared', async () => {
    const book = parseBuilderFees({
      [sim.venue.id]: {
        defaultGroup: 'spot',
        kindGroups: { perpetual: 'perps' },
        marketGroups: { 'BTC-PERP': 'one' },
        groups: { spot: '0.4', perps: '0.5', one: '0.4' },
      },
    });
    const doorWith = (over: Partial<ConstructorParameters<typeof UserVenueDoor>[0]>) =>
      new UserVenueDoor({
        connect: () => HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 }),
        appEnv: 'test',
        store: new InMemoryPreparedActionStore(),
        stepUp: allowAll,
        builder: BUILDER,
        slippageCapBps: null,
        closeSlippageBps: 1000,
        now: () => new Date(TEST_NOW_MS),
        listings: new StoreVenueRoutingGate(listedTestStore(['BTC-USDC', 'BTC-PERP'])),
        ...over,
      });
    expect(await doorWith({}).perpetualFees(principal, owner)).toEqual({ feeBps: a('0.5'), markets: [] });
    expect(await doorWith({ builder: null }).perpetualFees(principal, owner)).toBeNull();
    expect(await doorWith({ builder: { ...BUILDER, feeBps: 0n } }).perpetualFees(principal, owner)).toEqual({ feeBps: 0n, markets: [] });

    const ranked = doorWith({ builderFeesAt: async () => book, feeDiscounts: { rankBps: async () => 5000, coupons: null } });
    expect(await ranked.perpetualFees(principal, owner)).toEqual({ feeBps: a('0.2'), markets: [] });
    const own = doorWith({ builderFeesAt: async () => book });
    expect(await own.perpetualFees(principal, owner)).toEqual({ feeBps: a('0.5'), markets: [{ symbol: 'BTC-PERP', feeBps: a('0.4') }] });
    const leverage = await own.prepare(principal, {
      owner,
      signer,
      intent: { kind: 'update_leverage', symbol: 'BTC-PERP', leverageBps: 50_000, marginMode: 'isolated' },
      actionKey: `leverage:${USER}:perpetual-fees`,
    });
    await own.submit(principal, leverage.actionKey, await sign(leverage.prepared));
    const order = await own.prepare(principal, { owner, signer, intent: sell({ symbol: 'BTC-PERP' }) });
    expect(order.prepared.builderFee?.feeBps).toBe(a('0.4'));
  });

  it('a coupon that beats the rank is taken once and the order is signed at its rate; a replay takes nothing more', async () => {
    const coupons = new FixedFeeSaver(COUPON, 3);
    const d = door({ rankBps: async () => 25, coupons });
    const intent = sell();
    const preview = await d.preview(principal, owner, intent);
    expect(preview.value.builderFeeBps).toBe(BUILDER.feeBps);
    expect(preview.value.feeDiscount).toEqual({ source: 'coupon', bps: 5000, code: 'TEST-SAVER', voucherId: COUPON.voucherId });
    expect(coupons.calls.map((c) => c.mode)).toEqual(['quote']);
    const first = await d.prepare(principal, { owner, signer, intent });
    expect(first.prepared.builderFee).toEqual({ builder: BUILDER.address, feeBps: a('0.2') });
    expect(coupons.calls.filter((c) => c.mode === 'take')).toEqual([{ userId: USER, orderKey: intent.clientOrderKey, mode: 'take' }]);
    const again = await d.prepare(principal, { owner, signer, intent });
    expect(again).toMatchObject({ reused: true, prepared: { digest: first.prepared.digest } });
    expect(coupons.calls.filter((c) => c.mode === 'take')).toHaveLength(1);
    expect(coupons.usesLeft).toBe(2);
  });

  it('a rank discount that beats the coupon wins, and the coupon is left for another order', async () => {
    const coupons = new FixedFeeSaver(COUPON, 1);
    const d = door({ rankBps: async () => 6000, coupons });
    const prepared = await d.prepare(principal, { owner, signer, intent: sell() });
    expect(prepared.prepared.builderFee?.feeBps).toBe(a('0.2'));
    expect(coupons.calls.map((c) => c.mode)).toEqual(['quote']);
    expect(coupons.usesLeft).toBe(1);
  });

  it('svc-campaigns down: the order carries the normal builder fee in force, and the skipped discount is logged', async () => {
    const skipped: string[] = [];
    const down = new FixedFeeSaver(undefined);
    const d = door({ rankBps: async () => 25, coupons: down, skipped: (what) => skipped.push(what) });
    expect((await d.prepare(principal, { owner, signer, intent: sell() })).prepared.builderFee?.feeBps).toBe(a('0.5'));
    const preview = await d.preview(principal, owner, sell());
    expect(preview.value.feeDiscount).toBeNull();
    expect(skipped).toEqual(['coupon', 'coupon']);
    const none = door({ rankBps: async () => null, coupons: new FixedFeeSaver(null), skipped: (what) => skipped.push(what) });
    expect((await none.prepare(principal, { owner, signer, intent: sell() })).prepared.builderFee?.feeBps).toBe(a('0.5'));
    expect(skipped).toEqual(['coupon', 'coupon', 'rank']);
    expect((await door(undefined).prepare(principal, { owner, signer, intent: sell() })).prepared.builderFee?.feeBps).toBe(a('0.5'));
  });

  it('#13295: a retry after the rank changed returns the stored order, signed or not, at the fee it was prepared with', async () => {
    let rank = 6000;
    const d = door({ rankBps: async () => rank, coupons: null });
    const unsigned = sell();
    const first = await d.prepare(principal, { owner, signer, intent: unsigned });
    rank = 25;
    const again = await d.prepare(principal, { owner, signer, intent: unsigned });
    expect(again).toMatchObject({
      reused: true,
      signed: false,
      prepared: { digest: first.prepared.digest, builderFee: { feeBps: a('0.2') } },
    });
    await expect(d.prepare(principal, { owner, signer, intent: { ...unsigned, price: a('91000') } })).rejects.toMatchObject({
      code: 'idempotency.conflict',
    });
  });

  it('#13295: our builder fee itself changed between two prepares of one key: still trade.venue_builder_fee_changed', async () => {
    const store = new InMemoryPreparedActionStore();
    const intent = sell();
    const first = await door({ rankBps: async () => 6000, coupons: null }, store).prepare(principal, { owner, signer, intent });
    await door({ rankBps: async () => 6000, coupons: null }, store).submit(principal, first.actionKey, await sign(first.prepared));
    const after = new UserVenueDoor({
      connect: () => HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 }),
      appEnv: 'test',
      store,
      stepUp: allowAll,
      builder: { address: BUILDER.address, feeBps: a('0.4') },
      slippageCapBps: null,
      closeSlippageBps: 1000,
      now: () => new Date(TEST_NOW_MS),
      listings: new StoreVenueRoutingGate(listedTestStore(['BTC-USDC', 'BTC-PERP'])),
      feeDiscounts: { rankBps: async () => 5000, coupons: null },
    });
    await expect(after.prepare(principal, { owner, signer, intent })).rejects.toMatchObject({
      code: 'trade.venue_builder_fee_changed',
      status: 409,
    });
  });
});
