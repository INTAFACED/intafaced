import { beforeEach, describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import { parseAmount } from '@intafaced/ledger-client/money';
import type { PlaceUserOrderIntent, PreparedVenueAction, UserVenue, VenueIntent } from '@intafaced/venue-contracts';
import { TEST_VENUE_MARKETS, TestVenueSimulator, seedTestVenue, type TestVenueTypedData } from '@intafaced/venue-sim';
import { principalFor } from '../spot/testing.js';
import { InMemoryPreparedActionStore } from '../venue/prepared-action-store.js';
import { UserVenueDoor, type BuilderFeeValue } from '../venue/user-venue-door.js';
import { MemoryVenueListingStore } from '../venue/venue-listing-store.js';
import { LOCAL_TEST_SEED_APPROVER, LOCAL_TEST_SEED_OPERATOR, StoreVenueRoutingGate, assertTestListingsAllowed, parseTestListings, seedTestListings, type VenueDelistingNotices } from '../venue/venue-listing.js';
import { MemoryApprovalBook } from './common.js';
import { VENUE_DELISTING_SCHEDULE_ACTION, VENUE_LIMITS_SET_ACTION, VENUE_LISTING_SET_ACTION, VENUE_ROUTING_SET_ACTION, VenueMarketsAdmin, canonicalVenueDecimal, venueDelistingPayloadHash, venueLimitsPayloadHash, venueLimitsTarget, venueListingPayloadHash, venueListingTarget, venueRoutingPayloadHash } from './venue-markets.js';

const a = parseAmount;
const VENUE = 'test-venue-sim';
const PROPOSER = '33333333-3333-4333-8333-333333333333';
const APPROVER = '44444444-4444-4444-8444-444444444444';
const writer = () => principalFor(PROPOSER, ['admin:read', 'admin:write']);
const REASON = 'TEST: J-cex-spot-16 review';

const USER = '11111111-1111-4111-8111-1111111111c1';
const customer = { ...principalFor(USER, ['trade:read', 'trade:write']), sid: '33333333-3333-4333-8333-3333333333c3' } as Principal;
const key = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade venue markets desk')));
const owner = key.address.toLowerCase();
const signer = { role: 'owner' as const, address: owner };
async function sign(prepared: PreparedVenueAction) {
  const t = prepared.typedData as TestVenueTypedData;
  const signature = await key.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
  return { digest: prepared.digest, signature, signedBy: owner };
}
const BUILDER: BuilderFeeValue = { address: '0x00000000000000000000000000000000000000b1', feeBps: a('1') };

let n = 0;
const order = (over: Partial<PlaceUserOrderIntent> = {}): PlaceUserOrderIntent => ({
  kind: 'place_order',
  symbol: 'ETH-USDC',
  side: 'buy',
  type: 'limit',
  amount: a('1'),
  price: a('2000'),
  timeInForce: 'GTC',
  reduceOnly: false,
  clientOrderKey: `order:${USER}:venue-desk:${(n += 1)}`,
  builderFee: null,
  ...over,
});

describe('venue markets desk (J-cex-spot-16)', () => {
  let now: Date;
  let sim: TestVenueSimulator;
  let store: MemoryVenueListingStore;
  let book: MemoryApprovalBook;
  let published: Array<{ noticeKey: string; symbol: string; delistsAt: Date }>;
  let busDown: boolean;
  let desk: VenueMarketsAdmin;
  let door: UserVenueDoor;
  let approvalSeq: number;
  let notices: VenueDelistingNotices;

  beforeEach(async () => {
    now = new Date('2026-11-09T12:00:00.000Z');
    sim = new TestVenueSimulator({ clock: () => now, markets: TEST_VENUE_MARKETS, chainId: 84532 });
    await seedTestVenue(sim);
    sim.deposit({ venueId: VENUE, owner, subAccount: null }, 'USDC', a('10000000'), 'deposit:test:venue-desk');
    store = new MemoryVenueListingStore();
    book = new MemoryApprovalBook();
    published = [];
    busDown = false;
    approvalSeq = 0;
    notices = {
      async publish(x) {
        if (busDown) throw new Error('TEST bus down');
        published.push(x);
      },
    };
    desk = new VenueMarketsAdmin({ venue: async () => sim, store, approvals: book, notices, now: () => now });
    door = new UserVenueDoor({
      connect: async () => sim,
      appEnv: 'test',
      store: new InMemoryPreparedActionStore(),
      stepUp: { require: async () => ({ stepUpEventId: 'x', consumedAt: null, replayed: false }) },
      builder: BUILDER,
      slippageCapBps: null,
      closeSlippageBps: 1000,
      now: () => now,
      listings: new StoreVenueRoutingGate(store),
    });
    const approve = await door.prepare(customer, {
      owner,
      signer,
      intent: { kind: 'approve_builder_fee', builder: BUILDER.address, maxFeeBps: a('1') },
      actionKey: `approve-builder:${USER}:venue-desk`,
    });
    expect((await door.submit(customer, approve.actionKey, await sign(approve.prepared))).outcome).toMatchObject({ accepted: true });
  });

  function approved(actionType: string, targetId: string, expectedVersion: string, payloadHash: string, approverId = APPROVER) {
    const approvalId = `approval-${(approvalSeq += 1)}`;
    book.put({
      approvalId,
      actionType,
      targetService: 'svc-trade',
      targetId,
      expectedVersion,
      payloadHash,
      requesterId: PROPOSER,
      approverId,
      operationId: `op-${approvalId}`,
    });
    return { approvalId, operationId: `op-${approvalId}` };
  }

  async function list(symbol = 'ETH-USDC', opensAt = '2026-11-09T12:00:00.000Z', expectedVersion = '0') {
    const ids = approved(
      VENUE_LISTING_SET_ACTION,
      venueListingTarget(VENUE, symbol),
      expectedVersion,
      venueListingPayloadHash({ venueId: VENUE, symbol, opensAt, expectedVersion, reason: REASON }),
    );
    return desk.listingSet(writer(), { symbol, opensAt, expectedVersion, reason: REASON, ...ids });
  }
  async function route(routing: string, expectedVersion: string, symbol = 'ETH-USDC') {
    const ids = approved(
      VENUE_ROUTING_SET_ACTION,
      venueListingTarget(VENUE, symbol),
      expectedVersion,
      venueRoutingPayloadHash({ venueId: VENUE, symbol, routing, expectedVersion, reason: REASON }),
    );
    return desk.routingSet(writer(), { symbol, routing, expectedVersion, reason: REASON, ...ids });
  }
  async function limit(maxOrderQty: string, maxOrderNotional: string, expectedVersion = '0', symbol = 'ETH-USDC') {
    const ids = approved(
      VENUE_LIMITS_SET_ACTION,
      venueLimitsTarget(VENUE, symbol),
      expectedVersion,
      venueLimitsPayloadHash({
        venueId: VENUE,
        symbol,
        maxOrderQty: canonicalVenueDecimal(maxOrderQty),
        maxOrderNotional: canonicalVenueDecimal(maxOrderNotional),
        expectedVersion,
        reason: REASON,
      }),
    );
    return desk.limitsSet(writer(), { symbol, maxOrderQty, maxOrderNotional, expectedVersion, reason: REASON, ...ids });
  }
  async function delist(delistsAt: string, expectedVersion: string, symbol = 'ETH-USDC') {
    const ids = approved(
      VENUE_DELISTING_SCHEDULE_ACTION,
      venueListingTarget(VENUE, symbol),
      expectedVersion,
      venueDelistingPayloadHash({ venueId: VENUE, symbol, delistsAt, expectedVersion, reason: REASON }),
    );
    return desk.delistingSchedule(writer(), { symbol, delistsAt, expectedVersion, reason: REASON, ...ids });
  }
  const code = (p: Promise<unknown>) =>
    p.then(
      () => 'no refusal',
      (e: unknown) => (e as { code?: string }).code,
    );
  async function place(intent: PlaceUserOrderIntent) {
    const prepared = await door.prepare(customer, { owner, signer, intent });
    return door.submit(customer, prepared.actionKey, await sign(prepared.prepared));
  }
  async function cancel(symbol: string, clientOrderKey: string) {
    const intent: VenueIntent = { kind: 'cancel_order', symbol, clientOrderKey };
    const prepared = await door.prepare(customer, { owner, signer, intent });
    return door.submit(customer, prepared.actionKey, await sign(prepared.prepared));
  }
  const account = { venueId: VENUE, owner, subAccount: null };
  const openOrders = async () => (await sim.openOrders(account)).value.map((o) => [o.venueClientOrderId, o.status, o.remaining]);
















  it('no write cancels an order or touches an open one, and nothing on this path imports a ledger write', async () => {
    await list();
    await place(order({ price: a('1700'), amount: a('3') }));
    const before = await openOrders();
    const balancesBefore = (await sim.balances(account)).value;
    const realFetch = globalThis.fetch;
    const called: string[] = [];
    globalThis.fetch = (async (url: string | URL | Request) => {
      called.push(String(url));
      throw new Error('a venue market write must not call another service');
    }) as typeof fetch;
    try {
      await route('close_only', '1');
      await route('stop', '2');
      await limit('2', '4000');
      await route('show', '3');
      await delist('2026-12-01T00:00:00.000Z', '4');
    } finally {
      globalThis.fetch = realFetch;
    }
    expect(called).toEqual([]);
    expect(await openOrders()).toEqual(before);
    expect((await sim.balances(account)).value).toEqual(balancesBefore);
  });


});



describe('the LOCAL TEST listing seed', () => {
  const sim = () => new TestVenueSimulator({ clock: () => new Date('2026-11-09T12:00:00.000Z'), markets: TEST_VENUE_MARKETS });
  const at = new Date('2026-11-09T12:00:00.000Z');


  it('delists a market it seeded once it leaves the seed, and never one an operator listed or changed (#11105)', async () => {
    const store = new MemoryVenueListingStore();
    expect(await seedTestListings(store, sim(), ['BTC-USDC', 'BTC-PERP'], 'dev', at)).toEqual(['BTC-USDC', 'BTC-PERP']);
    await store.appendListing({
      venueId: VENUE,
      symbol: 'ETH-USDC',
      version: 1,
      change: 'listing',
      opensAt: at,
      delistsAt: null,
      routing: 'show',
      approvalId: 'approval-eth',
      proposerId: 'operator-a',
      approverId: 'operator-b',
      executorId: 'operator-a',
      reason: 'listed by two operators',
      recordedAt: at,
    });
    const later = new Date('2026-11-27T12:00:00.000Z');
    expect(await seedTestListings(store, sim(), ['BTC-PERP'], 'dev', later)).toEqual([]);
    const btc = await store.latestListing(VENUE, 'BTC-USDC');
    expect(btc && [btc.version, btc.change, btc.delistsAt?.toISOString(), btc.proposerId, btc.approverId]).toEqual([
      2,
      'delisting',
      later.toISOString(),
      LOCAL_TEST_SEED_OPERATOR,
      LOCAL_TEST_SEED_APPROVER,
    ]);
    expect((await store.latestListing(VENUE, 'BTC-PERP'))?.version).toBe(1);
    expect((await store.latestListing(VENUE, 'ETH-USDC'))?.version).toBe(1);
    await seedTestListings(store, sim(), ['BTC-PERP'], 'dev', new Date('2026-11-28T12:00:00.000Z'));
    expect((await store.latestListing(VENUE, 'BTC-USDC'))?.version).toBe(2);
  });

  it('is refused outside APP_ENV dev or test and on a venue that is not a TEST venue; blank lists nothing', async () => {
    for (const appEnv of [undefined, '', 'prod', 'staging', ' dev']) {
      expect(() => assertTestListingsAllowed(['BTC-USDC'], appEnv)).toThrow(/LOCAL TEST seed/);
      await expect(seedTestListings(new MemoryVenueListingStore(), sim(), ['BTC-USDC'], appEnv, at)).rejects.toThrow(/LOCAL TEST seed/);
    }
    expect(() => assertTestListingsAllowed([], 'prod')).not.toThrow();
    const s = sim();
    const live = Object.assign(Object.create(s) as UserVenue, { venue: { ...s.venue, proofLevel: 'live' as const } });
    await expect(seedTestListings(new MemoryVenueListingStore(), live, ['BTC-USDC'], 'dev', at)).rejects.toThrow(/not a TEST venue/);
    expect(parseTestListings('')).toEqual([]);
    expect(() => parseTestListings('btc usdc')).toThrow(/comma list/);
    expect(() => parseTestListings('BTC-USDC,,')).toThrow(/comma list/);
    expect(parseTestListings('BTC-PERP,xyz:TSLA-PERP')).toEqual(['BTC-PERP', 'xyz:TSLA-PERP']);
    for (const bad of ['XYZ:TSLA-PERP', 'xyz:', 'xyz:tsla-perp', 'a:b:C-PERP'])
      expect(() => parseTestListings(bad), bad).toThrow(/comma list/);
  });
});
