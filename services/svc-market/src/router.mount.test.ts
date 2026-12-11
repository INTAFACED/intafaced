import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryLedger, parseAmount, recipes } from '@intafaced/ledger-client';
import { marketPublicReviewSchema, marketReviewedListingSchema } from '@intafaced/contracts/market-procedures';
import { createMarketRouter } from './router.js';
import { stubApprovalConsumer } from './action-approval-consume.js';
import { CommerceService } from './commerce/commerce-service.js';
import { ReviewsService } from './reviews/reviews-service.js';
import type { SlotEntitlementSource, VendorEntitlement } from './stake-source.js';
import { MARKET_OPS_SCOPE, MarketError, VendorService } from './vendor-service.js';
import { marketLedgerOver } from './ledger-client.js';

process.env.INTAFACED_UNSIGNED_SANCTIONS_ROWS = 'off';

const SECRET = 'a-market-mount-test-edge-secret-long';
const USER = '11111111-1111-4111-8111-111111111111';
const OP = '33333333-3333-4333-8333-333333333333';
const CONFIRM = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const VENDOR = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-market' });

function principal(overrides: Partial<Principal> = {}): Principal {
  return {
    sub: USER,
    userId: USER,
    sid: '22222222-2222-4222-8222-222222222222',
    scopes: ['market:read', 'market:write'],
    tier: 'basic',
    mfa: false,
    expiresAt: new Date(Date.now() + 60_000),
    ...overrides,
  } as Principal;
}

const anonymous = () => edgeContext({ headers: { 'x-intafaced-region': 'DE' }, id: 'req-anon' });

function signed(p: Principal = principal()) {
  const raw = encodePrincipal(p);
  return edgeContext({
    headers: {
      'x-intafaced-principal': raw,
      'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'DE'),
      'x-intafaced-region': 'DE',
    },
    id: 'req-signed',
  });
}

const vendorRow = {
  id: VENDOR,
  userId: USER,
  displayName: 'Acme',
  description: 'I sell things',
  status: 'applied' as const,
  createdAt: '2026-08-08T10:00:00.000Z',
  updatedAt: '2026-08-08T10:00:00.000Z',
};

const slotRow = {
  id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  vendorId: VENDOR,
  ref: 'listing-1',
  claimedAt: '2026-08-08T10:00:00.000Z',
  releasedAt: null,
};

const publicRow = {
  id: VENDOR,
  displayName: 'Acme',
  description: 'I sell things',
  createdAt: '2026-08-08T10:00:00.000Z',
};

function stubVendors(overrides: Partial<VendorService> = {}): VendorService {
  return {
    applyAsVendor: vi.fn(async () => vendorRow),
    myVendor: vi.fn(async () => null),
    listApplications: vi.fn(async () => []),
    vet: vi.fn(async () => ({ changed: true, vendor: { ...vendorRow, status: 'approved' as const }, event: null })),
    history: vi.fn(async () => []),
    claimSlot: vi.fn(async () => ({ claimed: true, slot: slotRow })),
    releaseSlot: vi.fn(async () => ({ released: true })),
    slotStatus: vi.fn(async () => ({
      vendorId: VENDOR,
      status: 'approved' as const,
      tier: 'Operator',
      capacity: 3,
      held: 1,
      usable: 1,
      slots: [slotRow],
    })),
    publicProfile: vi.fn(async () => publicRow),
    listedVendors: vi.fn(async () => [publicRow]),
    listingEligibility: vi.fn(async () => ({ vendorId: VENDOR, listed: true })),
    ...overrides,
  } as VendorService;
}

describe('svc-market mount — perpetual proposal authority', () => {
  it('refuses a signed request under default blank screening before reaching the vendor service', async () => {
    const vendors = stubVendors();
    vi.stubEnv('INTAFACED_SCREENING_FAIL_CLOSED', undefined);
    vi.stubEnv('INTAFACED_REGION_FAIL_CLOSED', undefined);
    try {
      await expect(createMarketRouter(vendors).createCaller(signed()).mine()).rejects.toMatchObject({
        code: 'FORBIDDEN',
        cause: { decision: { code: 'denied.screening_unconfigured' } },
      });
      expect(vendors.myVendor).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });



});




describe('svc-market mount — the public marketplace', () => {

  it('serves the directory to a caller with no token at all', async () => {
    const vendors = stubVendors();
    await expect(createMarketRouter(vendors).createCaller(anonymous()).listed()).resolves.toEqual([publicRow]);
    expect(vendors.listedVendors).toHaveBeenCalledWith({ limit: undefined, signal: undefined });
  });




  it('serves the paged directory with its resume cursor to a caller with no token at all', async () => {
    const vendors = stubVendors({
      listedVendorsPage: vi.fn(async () => ({ vendors: [{ ...publicRow, userId: USER }], nextCursor: VENDOR })),
    } as Partial<VendorService>);
    const caller = createMarketRouter(vendors).createCaller(anonymous());
    await expect(caller.listedPage({ limit: 2, cursor: VENDOR })).resolves.toEqual({ vendors: [publicRow], nextCursor: VENDOR });
    expect(vendors.listedVendorsPage).toHaveBeenCalledWith({ limit: 2, cursor: VENDOR, signal: undefined });
    await expect(caller.listedPage({ limit: 2, cursor: 'not-a-cursor' })).rejects.toThrow();
  });


});

describe('svc-market mount — commerce scopes', () => {
  const listingId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  const purchaseId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  const listingRow = {
    id: listingId,
    vendorId: VENDOR,
    title: 'Bot',
    description: 'A bot',
    offerType: 'one_time' as const,
    assetId: 'USDT',
    price: '10',
    periodSeconds: null,
    status: 'active' as const,
    createdAt: '2026-08-09T00:00:00.000Z',
    updatedAt: '2026-08-09T00:00:00.000Z',
  };
  const reviewedRow = { ...listingRow, reviewState: 'approved' as const };

  function stubCommerce(opts?: { commissionBps: number | null }) {
    const commissionBps = opts?.commissionBps === undefined ? 500 : opts.commissionBps;
    return {
      programme: vi.fn(() => ({
        commissionBps,
        commissionConfigured: commissionBps !== null,
        purchaseHold: false,
        refundWindowSeconds: null,
        refundPolicy: null,
      })),
      createListing: vi.fn(async () => listingRow),
      archiveListing: vi.fn(async () => ({ ...listingRow, status: 'archived' as const })),
      myListings: vi.fn(async (_userId: string, _opts?: { limit?: number }) => [reviewedRow]),
      publicListings: vi.fn(async () => [reviewedRow]),
      purchase: vi.fn(async () => ({
        id: purchaseId,
        listingId,
        buyerId: USER,
        vendorId: VENDOR,
        vendorUserId: USER,
        assetId: 'USDT',
        price: '10',
        commissionBps: 500,
        status: 'settled' as const,
        ledgerTxId: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
        rejectionCode: null,
        createdAt: '2026-08-09T00:00:00.000Z',
        settledAt: '2026-08-09T00:00:00.000Z',
        accessUntil: null,
        periodSeconds: null,
        flow: 'pay' as const,
        refundWindowSeconds: null,
        holdPostedAt: null,
        refundWindowEndsAt: null,
        refundRequestedAt: null,
        outcome: null,
        outcomeTxId: null,
        outcomeAt: null,
      })),
      purchasesOf: vi.fn(async (_buyerId: string, _opts?: { limit?: number }): Promise<never[]> => []),
      cancelSubscription: vi.fn(),
      subscriptionAccess: vi.fn(),
      opsSales: vi.fn(),
      takedownListing: vi.fn(),
      myEarnings: vi.fn(),
    };
  }




  it('maps a mismatching payment receipt to a typed conflict', async () => {
    const commerce = stubCommerce();
    commerce.purchase = vi.fn(async () => {
      throw new MarketError('Receipt mismatch', 'market.purchase_receipt_mismatch');
    });
    await expect(
      createMarketRouter(stubVendors(), commerce as never)
        .createCaller(signed())
        .purchase({ listingId, purchaseId }),
    ).rejects.toMatchObject({
      code: 'CONFLICT',
      message: 'market.purchase_receipt_mismatch',
      cause: { code: 'market.purchase_receipt_mismatch' },
    });
  });




















  it('refuses ops.sales to a vendor session and a buyer session', async () => {
    const commerce = stubCommerce();
    commerce.opsSales = vi.fn();
    const vendor = principal({ scopes: ['market:write'], mfa: true });
    const buyer = principal({ scopes: ['market:read'] });
    const window = { from: '2026-01-01T00:00:00.000Z', to: '2026-02-01T00:00:00.000Z', limit: 10 };
    await expect(
      createMarketRouter(stubVendors(), commerce as never)
        .createCaller(signed(vendor))
        .ops.sales(window),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      createMarketRouter(stubVendors(), commerce as never)
        .createCaller(signed(buyer))
        .ops.sales(window),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(commerce.opsSales).not.toHaveBeenCalled();
  });

  it('refuses takedown without MFA even when market:ops is held', async () => {
    const commerce = stubCommerce();
    commerce.takedownListing = vi.fn();
    const operator = principal({ userId: OP, sub: OP, scopes: ['market:ops'], mfa: false });
    await expect(
      createMarketRouter(stubVendors(), commerce as never)
        .createCaller(signed(operator))
        .ops.takedownListing({
          listingId,
          reason: 'this listing breaks the catalogue rules',
          approvalId: 'appr-1',
          operationId: 'op-1',
          clientRequestId: 'td-1',
        }),
    ).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    expect(commerce.takedownListing).not.toHaveBeenCalled();
  });

  it('refuses myEarnings without market:read', async () => {
    const commerce = stubCommerce();
    commerce.myEarnings = vi.fn();
    const writer = principal({ scopes: ['market:write'] });
    await expect(
      createMarketRouter(stubVendors(), commerce as never)
        .createCaller(signed(writer))
        .myEarnings({ from: '2026-01-01T00:00:00.000Z', to: '2026-02-01T00:00:00.000Z' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(commerce.myEarnings).not.toHaveBeenCalled();
  });





  it('refuses invalid decimal quote prices through the actual public mount', async () => {
    const caller = createMarketRouter(stubVendors()).createCaller(anonymous());
    for (const price of [' ', '0', '-1', '1e2']) {
      await expect(caller.marketData.quote({ kind: 'index', price })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    }
  });
});


describe('svc-market mount — listings array and public reviews', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const migrations = readdirSync(join(here, '..', 'drizzle'))
    .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
    .sort()
    .map((f) => readFileSync(join(here, '..', 'drizzle', f), 'utf8'));

  const VENDOR_USER = '11111111-1111-4111-8111-111111111111';
  const BUYER_A = '22222222-2222-4222-8222-222222222222';
  const USER_B = '55555555-5555-4555-8555-555555555555';
  const OPERATOR = '33333333-3333-4333-8333-333333333333';

  class FixedEntitlement implements SlotEntitlementSource {
    async entitlementOf(): Promise<VendorEntitlement> {
      return { tierName: 'Operator', vendorSlots: 3 };
    }
  }

  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql!: TestDatabase['sql'];
  let commerce!: CommerceService;
  let reviews!: ReviewsService;

  beforeAll(async () => {
    const envUrl = process.env.TEST_DATABASE_URL?.trim();
    if (!envUrl) throw new Error('TEST_DATABASE_URL is required (database name must end with _test)');
    adminStop = async () => undefined;
    db = await createTestDatabase({ service: 'market', url: envUrl, migrations });
    sql = db.sql;
  }, 120_000);

  beforeEach(async () => {
    await sql`
      TRUNCATE market.reviews, market.listing_takedowns, market.subscription_state, market.purchases,
               market.listings, market.vendor_slots, market.vendor_status_events, market.vendors
      RESTART IDENTITY CASCADE
    `;
    const vendors = new VendorService(sql, new FixedEntitlement());
    const ledger = new MemoryLedger();
    commerce = new CommerceService(sql, vendors, marketLedgerOver(ledger), { commissionBps: 500 });
    reviews = new ReviewsService(sql);
    const vendor = await vendors.applyAsVendor({
      userId: VENDOR_USER,
      displayName: 'Acme Bots',
      description: 'I sell trading bots',
    });
    await vendors.vet({
      vendorId: vendor.id,
      decision: 'approved',
      reason: 'looks fine',
      actorId: OPERATOR,
      actorScope: MARKET_OPS_SCOPE,
    });
    await ledger.post(
      recipes.deposit({ userId: BUYER_A, assetId: 'USDT', amount: parseAmount('1000'), rail: 'test', railRef: 'buyer-a-mount' }),
    );
  });

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);

  function mount() {
    const vendors = new VendorService(sql, new FixedEntitlement());
    return createMarketRouter(vendors, commerce, undefined, stubApprovalConsumer(CONFIRM), reviews);
  }

  it('listings is an oldest-first array', async () => {
    const later = await commerce.createListing({
      userId: VENDOR_USER,
      title: 'Later bot',
      description: 'Created first, dated later',
      offerType: 'one_time',
      assetId: 'USDT',
      price: '12',
    });
    const earlier = await commerce.createListing({
      userId: VENDOR_USER,
      title: 'Earlier bot',
      description: 'Created second, dated earlier',
      offerType: 'one_time',
      assetId: 'USDT',
      price: '8',
    });
    await sql`
      UPDATE market.listings SET created_at = '2026-06-01T00:00:00.000Z'::timestamptz WHERE id = ${later.id}
    `;
    await sql`
      UPDATE market.listings SET created_at = '2026-01-01T00:00:00.000Z'::timestamptz WHERE id = ${earlier.id}
    `;

    const caller = mount().createCaller(anonymous());
    const reply = await caller.listings({ limit: 50 });
    expect(Array.isArray(reply)).toBe(true);
    expect(z.array(marketReviewedListingSchema).parse(reply)).toEqual(reply);
    expect(reply.map((row) => row.id)).toEqual([earlier.id, later.id]);
    expect(reply.map((row) => row.reviewState)).toEqual(['approved', 'approved']);
  });

  it('listingsPage refuses an omitted sort', async () => {
    const caller = mount().createCaller(anonymous());
    await expect(caller.listingsPage({ limit: 50 })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
      message: 'market.listings_sort_unset',
    });
  });

  it('reviews.list hides the buyer id and the purchase id from another customer', async () => {
    const listing = await commerce.createListing({
      userId: VENDOR_USER,
      title: 'Reviewed bot',
      description: 'A bot with one review',
      offerType: 'one_time',
      assetId: 'USDT',
      price: '10',
    });
    const purchase = await commerce.purchase({ buyerId: BUYER_A, listingId: listing.id, purchaseId: randomUUID() });
    const buyer = principal({ sub: BUYER_A, userId: BUYER_A, scopes: ['market:write'] });
    const other = principal({ sub: USER_B, userId: USER_B, scopes: ['market:read'] });
    const submitted = await mount()
      .createCaller(signed(buyer))
      .reviews.submit({ purchaseId: purchase.id, score: 5, text: 'Useful', clientRequestId: 'rv-mount-a' });
    expect(submitted.buyerId).toBe(BUYER_A);
    expect(submitted.purchaseId).toBe(purchase.id);

    const listed = await mount().createCaller(signed(other)).reviews.list({ listingId: listing.id, limit: 10 });
    for (const item of listed.reviews) {
      expect(Object.keys(item)).not.toContain('buyerId');
      expect(Object.keys(item)).not.toContain('purchaseId');
    }
    expect(JSON.stringify(listed)).not.toContain(BUYER_A);
    expect(JSON.stringify(listed)).not.toContain(purchase.id);
    expect(z.array(marketPublicReviewSchema).parse(listed.reviews)).toEqual(listed.reviews);
  });
});
