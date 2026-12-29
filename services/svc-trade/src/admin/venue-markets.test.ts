import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import { parseAmount } from '@intafaced/ledger-client/money';
import type { PlaceUserOrderIntent, PreparedVenueAction, UserVenue, VenueIntent } from '@intafaced/venue-contracts';
import { TEST_VENUE_MARKETS, TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import { principalFor } from '../spot/testing.js';
import { InMemoryPreparedActionStore } from '../venue/prepared-action-store.js';
import { seedTestVenueUnsigned } from '../venue/test-venue-door.testkit.js';
import { UserVenueDoor, type BuilderFeeValue } from '../venue/user-venue-door.js';
import { MemoryVenueListingStore, delistingNoticeKey } from '../venue/venue-listing-store.js';
import {
  StoreVenueRoutingGate,
  assertTestListingsAllowed,
  parseTestListings,
  seedTestListings,
  TestListingSeed,
  type VenueDelistingNotices,
} from '../venue/venue-listing.js';
import { MemoryApprovalBook } from './common.js';
import {
  VENUE_DELISTING_SCHEDULE_ACTION,
  VENUE_LIMITS_SET_ACTION,
  VENUE_LISTING_SET_ACTION,
  VENUE_ROUTING_SET_ACTION,
  VenueMarketsAdmin,
  canonicalVenueDecimal,
  venueDelistingPayloadHash,
  venueLimitsPayloadHash,
  venueLimitsTarget,
  venueListingPayloadHash,
  venueListingTarget,
  venueRoutingPayloadHash,
} from './venue-markets.js';

const a = parseAmount;
const VENUE = 'test-venue-sim';
const PROPOSER = '33333333-3333-4333-8333-333333333333';
const APPROVER = '44444444-4444-4444-8444-444444444444';
const writer = () => principalFor(PROPOSER, ['admin:read', 'admin:write']);
const reader = () => principalFor(PROPOSER, ['admin:read']);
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
    await seedTestVenueUnsigned(sim);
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

  it('#1 shows a venue market only once a second operator approved its listing, with the venue state beside ours', async () => {
    const before = await desk.list(reader());
    expect(before).toMatchObject({ venueId: VENUE, test: true, label: 'TEST' });
    const eth = before.markets.find((m) => m.symbol === 'ETH-USDC')!;
    expect(eth).toMatchObject({
      listing: null,
      venue: { listed: true, status: 'trading', maxOrderQty: '500', maxOrderNotional: '2000000' },
    });
    expect((await door.markets()).value.map((m) => m.symbol)).toEqual([]);
    expect(await code(door.preview(customer, owner, order()))).toBe('trade.venue_market_not_listed');
    expect(await code(door.prepare(customer, { owner, signer, intent: order() }))).toBe('trade.venue_market_not_listed');

    const written = await list();
    expect(written.listing).toMatchObject({ version: 1, change: 'listing', routing: 'show', proposerId: PROPOSER, approverId: APPROVER });
    const shown = (await door.markets()).value;
    expect(shown.map((m) => m.symbol)).toEqual(['ETH-USDC']);
    expect(shown[0]).toMatchObject({
      status: 'trading',
      listing: { version: 1, routing: 'show', open: true, delisted: false, maxOrderQty: null },
    });
    const after = (await desk.list(reader())).markets.find((m) => m.symbol === 'ETH-USDC')!;
    expect(after.listingHistory).toHaveLength(1);
    expect(after.listing).toMatchObject({ approverId: APPROVER, open: true });
  });

  it('#1 refuses a market the venue does not list, an approval bound to anything else, a stale version, and a reader', async () => {
    expect(await code(list('SOL-USDC'))).toBe('trade.venue_market_unknown');
    const ids = approved(VENUE_LISTING_SET_ACTION, venueListingTarget(VENUE, 'ETH-USDC'), '0', 'sha256:other-payload');
    expect(
      await code(
        desk.listingSet(writer(), {
          symbol: 'ETH-USDC',
          opensAt: '2026-11-09T12:00:00.000Z',
          expectedVersion: '0',
          reason: REASON,
          ...ids,
        }),
      ),
    ).toBe('approval_mismatch');
    expect(
      await code(
        desk.listingSet(writer(), {
          symbol: 'ETH-USDC',
          opensAt: '2026-11-09T12:00:00.000Z',
          expectedVersion: '0',
          reason: REASON,
          approvalId: 'none',
          operationId: 'op',
        }),
      ),
    ).toBe('approval_missing');
    expect(await store.listingVersions(VENUE)).toEqual([]);
    await list();
    expect(await code(list('ETH-USDC', '2026-11-10T00:00:00.000Z', '0'))).toBe('trade.venue_listing_stale');
    expect(
      await code(
        desk.listingSet(reader(), {
          symbol: 'ETH-USDC',
          opensAt: '2026-11-10T00:00:00.000Z',
          expectedVersion: '1',
          reason: REASON,
          approvalId: 'a',
          operationId: 'b',
        }),
      ),
    ).toBe('scope.denied');
  });

  it('#3 an approval the proposer approved themselves is never applied (identity refuses it action_approval.same_person first)', async () => {
    const opensAt = '2026-11-09T12:00:00.000Z';
    const ids = approved(
      VENUE_LISTING_SET_ACTION,
      venueListingTarget(VENUE, 'ETH-USDC'),
      '0',
      venueListingPayloadHash({ venueId: VENUE, symbol: 'ETH-USDC', opensAt, expectedVersion: '0', reason: REASON }),
      PROPOSER,
    );
    expect(await code(desk.listingSet(writer(), { symbol: 'ETH-USDC', opensAt, expectedVersion: '0', reason: REASON, ...ids }))).toBe(
      'approval_mismatch',
    );
    expect(await store.listingVersions(VENUE)).toEqual([]);
  });

  it('a retry of an approved write writes nothing new and answers the version it wrote; the same approval for another change refuses', async () => {
    const opensAt = '2026-11-09T12:00:00.000Z';
    const ids = approved(
      VENUE_LISTING_SET_ACTION,
      venueListingTarget(VENUE, 'ETH-USDC'),
      '0',
      venueListingPayloadHash({ venueId: VENUE, symbol: 'ETH-USDC', opensAt, expectedVersion: '0', reason: REASON }),
    );
    const first = await desk.listingSet(writer(), { symbol: 'ETH-USDC', opensAt, expectedVersion: '0', reason: REASON, ...ids });
    const again = await desk.listingSet(writer(), { symbol: 'ETH-USDC', opensAt, expectedVersion: '0', reason: REASON, ...ids });
    expect(again).toEqual(first);
    expect(await store.listingVersions(VENUE)).toHaveLength(1);
    expect(
      await code(
        desk.listingSet(writer(), {
          symbol: 'ETH-USDC',
          opensAt: '2026-11-11T00:00:00.000Z',
          expectedVersion: '0',
          reason: REASON,
          ...ids,
        }),
      ),
    ).toBe('approval_reused');
  });

  it('#1 a market opening later shows, and refuses orders until it opens', async () => {
    await list('ETH-USDC', '2026-11-10T00:00:00.000Z');
    expect((await door.markets()).value[0]!.listing).toMatchObject({ open: false });
    expect(await code(door.prepare(customer, { owner, signer, intent: order() }))).toBe('trade.venue_market_not_open');
    now = new Date('2026-11-10T00:00:01.000Z');
    expect(await place(order())).toMatchObject({ outcome: { definite: true, accepted: true } });
  });

  it('#4 stop routing: new orders refuse with our state, cancels still work, the in-flight order keeps its venue state; nothing is cancelled', async () => {
    await list();
    const resting = order({ price: a('1900'), amount: a('2') });
    expect(await place(resting)).toMatchObject({ outcome: { accepted: true, order: { status: 'open' } } });
    const early = await door.prepare(customer, { owner, signer, intent: order({ price: a('1800') }) });
    const before = await openOrders();

    await route('stop', '1');
    expect(await openOrders()).toEqual(before);
    expect(await code(door.prepare(customer, { owner, signer, intent: order() }))).toBe('trade.venue_routing_stopped');
    expect(await code(door.preview(customer, owner, order()))).toBe('trade.venue_routing_stopped');
    expect(await code(door.prepare(customer, { owner, signer, intent: order({ reduceOnly: true }) }))).toBe('trade.venue_routing_stopped');
    expect(await code(door.submit(customer, early.actionKey, await sign(early.prepared)))).toBe('trade.venue_routing_stopped');
    expect(await openOrders()).toEqual(before);
    expect((await door.markets()).value[0]).toMatchObject({ status: 'trading', listing: { routing: 'stop' } });
    expect((await sim.orderByClientId(account, before[0]![0] as string)).value).toMatchObject({ status: 'open' });
    expect(await cancel('ETH-USDC', resting.clientOrderKey)).toMatchObject({ outcome: { accepted: true, order: { status: 'canceled' } } });
  });

  // Catches: our stop, a new limit or a planned maintenance not shown while the venue's own row stays the same object; the test venue makes new rows each time.
  it('what we say about a market shows at once, also while nothing moved at the venue', async () => {
    await list();
    const still = await sim.markets(null);
    const venue = Object.assign(Object.create(sim) as TestVenueSimulator, { markets: async () => still });
    let windows: { id: string; title: string; markets: string[]; startsAt: string | null; endsAt: string | null }[] = [];
    const shown = new UserVenueDoor({
      connect: async () => venue,
      appEnv: 'test',
      store: new InMemoryPreparedActionStore(),
      stepUp: { require: async () => ({ stepUpEventId: 'x', consumedAt: null, replayed: false }) },
      builder: BUILDER,
      slippageCapBps: null,
      now: () => now,
      listings: new StoreVenueRoutingGate(store),
      maintenanceBoard: async () => ({ windows }),
    });
    const both = async () => [(await shown.markets()).value[0], (await shown.marketStates()).value.markets[0]];
    const none = { listing: { routing: 'show', delisted: false }, upcomingMaintenance: { status: 'none' } };
    expect(await both()).toMatchObject([none, none]);
    await route('stop', '1');
    expect(await both()).toMatchObject([{ listing: { routing: 'stop' } }, { listing: { routing: 'stop' } }]);
    await limit('5.50', '15000');
    expect((await shown.markets()).value[0]!.listing).toMatchObject({ maxOrderQty: a('5.5'), maxOrderNotional: a('15000') });
    windows = [{ id: 'w1', title: 'TEST', markets: ['market-eth-usdc'], startsAt: '2026-11-09T12:00:01.000Z', endsAt: null }];
    const planned = { upcomingMaintenance: { status: 'scheduled', noticeId: 'w1' } };
    expect(await both()).toMatchObject([planned, planned]);
    now = new Date('2026-11-09T12:00:01.000Z');
    const running = { upcomingMaintenance: { status: 'in_progress' } };
    expect(await both()).toMatchObject([running, running]);
  });

  it('#2 close-only routes reduce-only orders only', async () => {
    await list('BTC-PERP');
    await route('close_only', '1', 'BTC-PERP');
    const gate = new StoreVenueRoutingGate(store);
    const perp = order({ symbol: 'BTC-PERP', price: a('60000'), amount: a('0.1') });
    await expect(gate.admitPlace(VENUE, perp, now)).rejects.toMatchObject({ code: 'trade.venue_routing_close_only' });
    await expect(gate.admitPlace(VENUE, { ...perp, reduceOnly: true }, now)).resolves.toBeUndefined();
  });

  it('#6 an approved limit records who approved it, refuses larger orders, and leaves open orders as they were', async () => {
    await list();
    expect(await place(order({ price: a('1500'), amount: a('20') }))).toMatchObject({
      outcome: { accepted: true, order: { status: 'open' } },
    });
    const before = await openOrders();
    const written = await limit('5.50', '15000');
    expect(written.limits).toMatchObject({
      version: 1,
      maxOrderQty: '5.5',
      maxOrderNotional: '15000',
      venueMaxOrderQtyAtWrite: '500',
      venueMaxOrderNotionalAtWrite: '2000000',
      proposerId: PROPOSER,
      approverId: APPROVER,
      executorId: PROPOSER,
    });
    expect(await openOrders()).toEqual(before);
    expect(await code(door.prepare(customer, { owner, signer, intent: order({ amount: a('6') }) }))).toBe('trade.venue_order_above_limit');
    expect(await code(door.prepare(customer, { owner, signer, intent: order({ amount: a('5'), price: a('3000.1') }) }))).toBe(
      'trade.venue_order_above_limit',
    );
    expect(await place(order({ amount: a('5'), price: a('1500') }))).toMatchObject({ outcome: { accepted: true } });
    expect((await door.markets()).value[0]!.listing).toMatchObject({ maxOrderQty: a('5.5'), maxOrderNotional: a('15000') });
    await limit('8', '20000', '1');
    const row = (await desk.list(reader())).markets.find((m) => m.symbol === 'ETH-USDC')!;
    expect(row.limitHistory.map((l) => [l.version, l.maxOrderQty, l.approverId])).toEqual([
      [1, '5.5', APPROVER],
      [2, '8', APPROVER],
    ]);
    expect((await openOrders()).find((o) => o[0] === before[0]![0])).toEqual(before[0]);
  });

  it('#8 a delisting refuses blank, malformed and past dates; once approved customers get one dated notice, and opens refuse after the date', async () => {
    expect(await code(delist('2026-12-01T00:00:00.000Z', '0'))).toBe('trade.venue_listing_missing');
    await list();
    const ids = approved(VENUE_DELISTING_SCHEDULE_ACTION, venueListingTarget(VENUE, 'ETH-USDC'), '1', 'sha256:x');
    for (const blank of [null, '']) {
      expect(
        await code(
          desk.delistingSchedule(writer(), { symbol: 'ETH-USDC', delistsAt: blank, expectedVersion: '1', reason: REASON, ...ids }),
        ),
      ).toBe('trade.venue_delisting_date_blank');
    }
    expect(await code(delist('1 Dec', '1'))).toBe('trade.venue_delisting_date_invalid');
    expect(await code(delist('2027-02-30T00:00:00Z', '1'))).toBe('trade.venue_delisting_date_invalid');
    expect(await code(delist('2026-11-09T11:00:00.000Z', '1'))).toBe('trade.venue_delisting_not_future');

    const resting = order({ price: a('1900'), amount: a('1') });
    await place(resting);
    const before = await openOrders();
    const delistsAt = '2026-12-01T00:00:00.000Z';
    const written = await delist(delistsAt, '1');
    expect(written.listing).toMatchObject({ version: 2, change: 'delisting', delistsAt, approverId: APPROVER });
    const key = delistingNoticeKey(VENUE, 'ETH-USDC', new Date(delistsAt));
    expect(published.map((p) => [p.noticeKey, p.symbol, p.delistsAt.toISOString()])).toEqual([[key, 'ETH-USDC', delistsAt]]);
    expect(written.delistingNotice).toMatchObject({ noticeKey: key, publishedAt: now.toISOString() });
    expect(await openOrders()).toEqual(before);
    expect(await code(delist('2026-12-15T00:00:00.000Z', '2'))).toBe('trade.venue_delisting_already_scheduled');
    await desk.list(reader());
    expect(published).toHaveLength(1);

    expect(await place(order({ price: a('1800') }))).toMatchObject({ outcome: { accepted: true } });
    now = new Date('2026-12-01T00:00:00.000Z');
    expect(await code(door.prepare(customer, { owner, signer, intent: order() }))).toBe('trade.venue_market_delisted');
    expect((await door.markets()).value[0]!.listing).toMatchObject({ delisted: true, delistsAt: new Date(delistsAt) });
    expect(await cancel('ETH-USDC', resting.clientOrderKey)).toMatchObject({ outcome: { accepted: true } });
    await expect(new StoreVenueRoutingGate(store).admitPlace(VENUE, order({ reduceOnly: true }), now)).resolves.toBeUndefined();
  });
});

describe('the LOCAL TEST listing seed', () => {
  const sim = () => new TestVenueSimulator({ clock: () => new Date('2026-11-09T12:00:00.000Z'), markets: TEST_VENUE_MARKETS });
  const at = new Date('2026-11-09T12:00:00.000Z');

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
    expect(parseTestListings('kPEPE-PERP,xyz:NVDA-PERP')).toEqual(['kPEPE-PERP', 'xyz:NVDA-PERP']);
    expect(() => parseTestListings('btc usdc')).toThrow(/comma list/);
    expect(() => parseTestListings('BTC-USDC,,')).toThrow(/comma list/);
    expect(parseTestListings('BTC-PERP,xyz:TSLA-PERP')).toEqual(['BTC-PERP', 'xyz:TSLA-PERP']);
    for (const bad of ['XYZ:TSLA-PERP', 'xyz:', 'xyz:tsla-perp', 'a:b:C-PERP'])
      expect(() => parseTestListings(bad), bad).toThrow(/comma list/);
  });

  describe('when the venue answers before it has read its markets', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    const start = (symbols: readonly string[] = ['*']) => {
      const s = sim();
      const read = { it: false, asked: 0 };
      const venue = Object.assign(Object.create(s) as UserVenue, {
        markets: async (account: null) => {
          read.asked += 1;
          const list = await s.markets(account);
          return read.it ? list : { ...list, value: [] };
        },
      });
      const store = new MemoryVenueListingStore();
      const said: string[] = [];
      const log = (err: unknown) => said.push(String(err));
      const seed = new TestListingSeed({ store, symbols, appEnv: 'dev', now: () => at, log });
      const listed = async () => (await store.latestListings(VENUE)).length;
      return { seed, venue, read, said, listed };
    };

    it('lists them within a moment of their coming and not a minute later', async () => {
      const { seed, venue, read, said, listed } = start();
      seed.connected(venue);
      await vi.advanceTimersByTimeAsync(1_200);
      expect(await listed()).toBe(0);
      expect(said[0]).toMatch(/has not read its markets yet/);
      read.it = true;
      await vi.advanceTimersByTimeAsync(1_000);
      expect(await listed()).toBe(TEST_VENUE_MARKETS.length);
      const { asked } = read;
      await vi.advanceTimersByTimeAsync(120_000);
      expect(read.asked).toBe(asked);
    });

    it('leaves it to the sweep of every minute after eight tries, and asks for nothing when there is nothing to list', async () => {
      const waits = start();
      waits.seed.connected(waits.venue);
      await vi.advanceTimersByTimeAsync(600_000);
      expect(waits.read.asked).toBe(8);
      waits.read.it = true;
      await waits.seed.retry();
      expect(await waits.listed()).toBe(TEST_VENUE_MARKETS.length);

      const none = start([]);
      none.seed.connected(none.venue);
      await vi.advanceTimersByTimeAsync(600_000);
      expect(none.read.asked).toBe(0);
    });
  });
});
