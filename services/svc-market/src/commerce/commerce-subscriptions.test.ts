import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryLedger, formatAmount, parseAmount as amt, houseFees, userAvailable, recipes } from '@intafaced/ledger-client';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLedgerClient } from '../ledger-client.js';
import { postRecipeRequest } from '@intafaced/ledger-client/post-recipe';
import { MARKET_OPS_SCOPE, VendorService } from '../vendor-service.js';
import type { SlotEntitlementSource, VendorEntitlement } from '../stake-source.js';
import { CommerceService } from './commerce-service.js';
import { marketLedgerOver } from '../ledger-client.js';

/**
 * market.commerce Stage C3 — listing subscriptions.
 *
 * Period from the listing (no default month). One period posts existing
 * marketPurchase. Cancel stops new access without a reverse recipe. Past-due
 * is a named refuse, not a fake paid state. Catalogue is honest.
 *
 * Recurring subscribe stays Q-market refuse — this file does not invent an
 * automatic charge product.
 *
 * H8a PG-hard: this file never `describe.skip` / `postgresAvailable`. CI uses
 * TEST_DATABASE_URL (per-run database via `createTestDatabase` so schema-qualified
 * `market.*` SQL stays on `market`). Local without that env starts Testcontainers
 * `postgres:16-alpine`. Docker/PG down is a failed suite, not a green skip.
 */

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

const VENDOR_USER = '11111111-1111-4111-8111-111111111111';
const BUYER = '22222222-2222-4222-8222-222222222222';
const OPERATOR = '33333333-3333-4333-8333-333333333333';
const PERIOD = 3_600;

const H8A_IMAGE = 'postgres:16-alpine';

class FixedEntitlement implements SlotEntitlementSource {
  constructor(public vendorSlots = 3) {}
  async entitlementOf(): Promise<VendorEntitlement> {
    return { tierName: 'Operator', vendorSlots: this.vendorSlots };
  }
}

async function openH8aAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) {
    return { url: envUrl, stop: async () => undefined };
  }

  try {
    const container = await testPostgres(H8A_IMAGE)
      .withDatabase('intafaced_h8a_test')
      .withUsername('intafaced')
      .withPassword('intafaced')
      .start();
    return {
      url: container.getConnectionUri(),
      stop: async () => {
        await container.stop();
      },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(
      `H8a: market commerce-subscriptions is PG-hard (no skip-green). ` +
        `TEST_DATABASE_URL unset and Testcontainers could not start ${H8A_IMAGE}: ${msg}`,
    );
  }
}

describe('Stage C3 listing subscriptions', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql!: TestDatabase['sql'];
  let stakes: FixedEntitlement;
  let vendors: VendorService;
  let ledger: MemoryLedger;
  let clock: Date;
  let commerce: CommerceService;

  async function approvedVendor(): Promise<void> {
    const v = await vendors.applyAsVendor({
      userId: VENDOR_USER,
      displayName: 'Acme Bots',
      description: 'I sell trading bots',
    });
    await vendors.vet({
      vendorId: v.id,
      decision: 'approved',
      reason: 'looks fine',
      actorId: OPERATOR,
      actorScope: MARKET_OPS_SCOPE,
    });
  }

  async function fundBuyer(): Promise<void> {
    await ledger.post(
      recipes.deposit({
        userId: BUYER,
        assetId: 'USDT',
        amount: amt('1000'),
        rail: 'test',
        railRef: `buyer-seed-${randomUUID()}`,
      }),
    );
  }

  beforeAll(async () => {
    const admin = await openH8aAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'market', url: admin.url, migrations });
    sql = db.sql;
  }, 120_000);

  beforeEach(async () => {
    await sql`
      TRUNCATE market.subscription_state, market.purchases, market.listings, market.vendor_slots,
               market.vendor_status_events, market.vendors
      RESTART IDENTITY CASCADE
    `;
    stakes = new FixedEntitlement(3);
    vendors = new VendorService(sql, stakes);
    ledger = new MemoryLedger();
    clock = new Date('2026-08-16T00:00:00.000Z');
    commerce = new CommerceService(sql, vendors, marketLedgerOver(ledger), {
      commissionBps: 500,
      now: () => new Date(clock.getTime()),
    });
  });

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);

  it('replays a settled marketPurchase without a second post when getTxByKey throws', async () => {
    await approvedVendor();
    const book = new MemoryLedger();
    await book.post(
      recipes.deposit({
        userId: BUYER,
        assetId: 'USDT',
        amount: amt('1000'),
        rail: 'test',
        railRef: `buyer-seed-retry-${randomUUID()}`,
      }),
    );

    // Same factory index.ts passes into CommerceService. With /trpc/txByKey returning 404 below, getTxByKey throws.
    const http = createLedgerClient('http://ledger.test', 'internal-secret-internal-secret-32');

    const posts: string[] = [];
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (!url.endsWith('/trpc/postRecipe')) {
        return new Response('no door', { status: 404 });
      }
      // The door builds the post from the named recipe, as svc-ledger does.
      const request = postRecipeRequest(JSON.parse(String(init?.body ?? '{}'))).request;
      posts.push(request.idempotencyKey);
      const tx = await book.post(request);
      const { idempotencyKey, module, reason } = request;
      return new Response(
        JSON.stringify({ txId: tx.id, hash: tx.hash, postedAt: tx.postedAt.toISOString(), idempotencyKey, module, reason, entries: [] }),
        {
          status: 200,
          headers: { 'content-type': 'application/json' },
        },
      );
    });

    try {
      await expect(http.getTxByKey(`market.purchase:${randomUUID()}`)).rejects.toThrow(/\/trpc\/txByKey failed \(404\)/);
      const open = new CommerceService(sql, vendors, http, {
        commissionBps: 500,
        now: () => new Date(clock.getTime()),
      });

      await expect(
        open.createListing({
          userId: VENDOR_USER,
          title: 'Blank',
          description: 'no price',
          offerType: 'subscription',
          assetId: 'USDT',
          price: '   ',
          periodSeconds: PERIOD,
        }),
      ).rejects.toMatchObject({ code: 'market.listing_invalid_price' });
      expect(posts).toEqual([]);

      const passListing = await open.createListing({
        userId: VENDOR_USER,
        title: 'Still open',
        description: 'gates still pass',
        offerType: 'subscription',
        assetId: 'USDT',
        price: '100',
        periodSeconds: PERIOD,
      });
      const passId = randomUUID();
      const first = await open.purchase({ buyerId: BUYER, listingId: passListing.id, purchaseId: passId });
      expect(first.status).toBe('settled');
      expect(first.ledgerTxId).toBeTruthy();
      expect(posts).toEqual([`market.purchase:${passId}`]);

      const accessUntil = new Date(clock.getTime() + PERIOD * 1000).toISOString();
      const passAgain = await open.purchase({ buyerId: BUYER, listingId: passListing.id, purchaseId: passId });
      expect(passAgain.status).toBe('settled');
      expect(passAgain.ledgerTxId).toBe(first.ledgerTxId);
      expect(passAgain.price).toBe('100');
      expect(passAgain.commissionBps).toBe(500);
      expect(passAgain.accessUntil).toBe(accessUntil);
      expect(posts).toEqual([`market.purchase:${passId}`]);

      const pendingListing = await open.createListing({
        userId: VENDOR_USER,
        title: 'Posted',
        description: 'already settled',
        offerType: 'subscription',
        assetId: 'USDT',
        price: '100',
        periodSeconds: PERIOD,
      });
      const pendingId = randomUUID();
      const pending = await open.purchase({ buyerId: BUYER, listingId: pendingListing.id, purchaseId: pendingId });
      expect(pending.ledgerTxId).toBeTruthy();

      const stuckListing = await open.createListing({
        userId: VENDOR_USER,
        title: 'Stuck',
        description: 'settled without access',
        offerType: 'subscription',
        assetId: 'USDT',
        price: '100',
        periodSeconds: PERIOD,
      });
      const stuckId = randomUUID();
      const stuck = await open.purchase({ buyerId: BUYER, listingId: stuckListing.id, purchaseId: stuckId });
      expect(posts).toEqual([`market.purchase:${passId}`, `market.purchase:${pendingId}`, `market.purchase:${stuckId}`]);

      await open.cancelSubscription({ buyerId: BUYER, listingId: pendingListing.id });
      await open.cancelSubscription({ buyerId: BUYER, listingId: stuckListing.id });
      await open.archiveListing({ userId: VENDOR_USER, listingId: pendingListing.id });
      await open.archiveListing({ userId: VENDOR_USER, listingId: stuckListing.id });
      await sql`UPDATE market.purchases SET access_until = NULL WHERE id = ${stuckId}`;
      const mine = await vendors.myVendor(VENDOR_USER);
      await vendors.vet({
        vendorId: mine!.id,
        decision: 'suspended',
        reason: 'gates must not block a posted purchase',
        actorId: OPERATOR,
        actorScope: MARKET_OPS_SCOPE,
      });
      await sql`
        UPDATE market.listings SET price = '999'::numeric
         WHERE id IN (${passListing.id}, ${pendingListing.id}, ${stuckListing.id})
      `;

      const hostile = new CommerceService(sql, vendors, http, {
        commissionBps: null,
        now: () => new Date(clock.getTime()),
      });

      const resumed = await hostile.purchase({ buyerId: BUYER, listingId: pendingListing.id, purchaseId: pendingId });
      expect(resumed.status).toBe('settled');
      expect(resumed.ledgerTxId).toBe(pending.ledgerTxId);
      expect(resumed.price).toBe('100');
      expect(resumed.commissionBps).toBe(500);
      expect(resumed.accessUntil).toBe(accessUntil);
      expect(posts).toHaveLength(3);
      expect(formatAmount((await book.balance(userAvailable(BUYER, 'USDT'))).amount)).toBe('700');
      expect(formatAmount((await book.balance(userAvailable(VENDOR_USER, 'USDT'))).amount)).toBe('285');
      expect(formatAmount((await book.balance(houseFees('market', 'USDT'))).amount)).toBe('15');

      await expect(hostile.subscriptionAccess({ buyerId: BUYER, listingId: pendingListing.id })).resolves.toEqual({
        granted: true,
        listingId: pendingListing.id,
        buyerId: BUYER,
        accessUntil,
      });
      await expect(hostile.subscriptionAccess({ buyerId: BUYER, listingId: stuckListing.id })).resolves.toEqual({
        granted: true,
        listingId: stuckListing.id,
        buyerId: BUYER,
        accessUntil,
      });

      const stuckAgain = await hostile.purchase({ buyerId: BUYER, listingId: stuckListing.id, purchaseId: stuckId });
      expect(stuckAgain.status).toBe('settled');
      expect(stuckAgain.ledgerTxId).toBe(stuck.ledgerTxId);
      expect(stuckAgain.price).toBe('100');
      expect(stuckAgain.commissionBps).toBe(500);
      expect(stuckAgain.accessUntil).toBe(accessUntil);
      expect(posts).toHaveLength(3);

      await expect(hostile.purchase({ buyerId: BUYER, listingId: passListing.id, purchaseId: randomUUID() })).rejects.toMatchObject({
        code: 'market.commission_not_configured',
      });
      expect(posts).toHaveLength(3);
      expect(formatAmount((await book.balance(userAvailable(BUYER, 'USDT'))).amount)).toBe('700');
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
