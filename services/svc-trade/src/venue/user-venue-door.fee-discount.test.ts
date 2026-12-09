import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import type { StepUpCheck } from '@intafaced/contracts';
import { parseAmount } from '@intafaced/ledger-client/money';
import type { PlaceUserOrderIntent, PreparedVenueAction } from '@intafaced/venue-contracts';
import { startTestVenueServer, type TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import { parseBuilderFees } from './builder-fee-versions.js';
import { HttpUserVenue } from './http-user-venue.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
import { UserVenueDoor, type BuilderFeeDiscounts, type BuilderFeeValue } from './user-venue-door.js';

// J-campaigns-09 #2 #3 (CM-vouchers-coupons-02): our builder fee on a venue order, less the larger of the person's rank
// discount and their best fee-saver coupon. The coupon is taken once per order key and only when it wins; svc-campaigns
// down leaves the order on the rank's rate (or the fee in force); an order keeps the fee it was signed with. TEST values:
// a 0.5 bp builder fee, a 25 bps-of-the-fee rank, a coupon taking half of the fee.

const a = parseAmount;
const USER = '11111111-1111-4111-8111-1111111111c9';
const principal = {
  sub: USER,
  userId: USER,
  sid: '33333333-3333-4333-8333-3333333333c9',
  scopes: ['trade:read', 'trade:write'],
  tier: 'basic',
  mfa: false,
  expiresAt: new Date(Date.now() + 600_000),
} as Principal;
const key = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade fee discount')));
const owner = key.address.toLowerCase();
const signer = { role: 'owner' as const, address: owner };
const BUILDER: BuilderFeeValue = { address: '0x00000000000000000000000000000000000000b1', feeBps: a('0.5') };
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
      now: () => new Date(),
      listings: new StoreVenueRoutingGate(listedTestStore(['BTC-USDC', 'BTC-PERP'])),
      ...(feeDiscounts ? { feeDiscounts } : {}),
    });
  }
  // A spot sell resting above the TEST book: it carries our builder fee (a spot buy carries none).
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
      now: () => new Date(),
      listings: new StoreVenueRoutingGate(listedTestStore(['BTC-USDC', 'BTC-PERP'])),
    });
    expect(await d.builderFeeFor('BTC-PERP', 'buy')).toEqual({ carries: true, feeBps: a('0.3') });
    expect(await d.builderFeeFor('BTC-PERP', 'sell')).toEqual({ carries: true, feeBps: a('0.3') });
    expect(await d.builderFeeFor('BTC-USDC', 'sell')).toEqual({ carries: true, feeBps: a('0.4') });
    expect(await d.builderFeeFor('BTC-USDC', 'buy')).toEqual({ carries: false });
    // The preview carries the versioned builder fee rate (null on a spot buy, which carries none).
    const sellPreview = await d.preview(principal, owner, sell());
    expect(sellPreview.value.builderFeeBps).toBe(a('0.4'));
    const buyPreview = await d.preview(principal, owner, sell({ side: 'buy', price: a('50000') }));
    expect(buyPreview.value.builderFeeBps).toBeNull();
    // The spot sell is prepared for signing at the spot rate.
    const prepared = await d.prepare(principal, { owner, signer, intent: sell() });
    expect(prepared.prepared.builderFee).toEqual({ builder: BUILDER.address, feeBps: a('0.4') });
  });

  it('#13295: a retry of the same signed order while the rank read fails returns the first order', async () => {
    let rank: number | null = 6000;
    const d = door({ rankBps: async () => rank, coupons: null });
    const intent = sell();
    const first = await d.prepare(principal, { owner, signer, intent });
    expect(first.prepared.builderFee?.feeBps).toBe(a('0.2'));
    const sent = await d.submit(principal, first.actionKey, await sign(first.prepared));
    expect(sent.outcome).toMatchObject({ accepted: true });
    rank = null; // the rank read is briefly unavailable
    const again = await d.prepare(principal, { owner, signer, intent });
    expect(again).toMatchObject({ reused: true, signed: true, prepared: { digest: first.prepared.digest } });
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
    // Another change to the order under the same key is still "key reused", never a quiet reprice.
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
      now: () => new Date(),
      listings: new StoreVenueRoutingGate(listedTestStore(['BTC-USDC', 'BTC-PERP'])),
      feeDiscounts: { rankBps: async () => 5000, coupons: null },
    });
    // 0.4 less half is 0.2, the stored fee: the discount alone never hides that our fee changed.
    await expect(after.prepare(principal, { owner, signer, intent })).rejects.toMatchObject({
      code: 'trade.venue_builder_fee_changed',
      status: 409,
    });
  });
});
