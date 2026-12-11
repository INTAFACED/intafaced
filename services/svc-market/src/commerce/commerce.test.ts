import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryLedger, formatAmount, parseAmount as amt, houseFees, userAvailable, recipes } from '@intafaced/ledger-client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MARKET_OPS_SCOPE, VendorService } from '../vendor-service.js';
import { createStakeSource, type SlotEntitlementSource, type VendorEntitlement } from '../stake-source.js';
import { CommerceService } from './commerce-service.js';
import { marketLedgerOver } from '../ledger-client.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

const VENDOR_USER = '11111111-1111-4111-8111-111111111111';
const BUYER = '22222222-2222-4222-8222-222222222222';
const OPERATOR = '33333333-3333-4333-8333-333333333333';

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
      `H8a: market commerce is PG-hard (no skip-green). ` +
        `TEST_DATABASE_URL unset and Testcontainers could not start ${H8A_IMAGE}: ${msg}`,
    );
  }
}


describe('market.commerce', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql!: TestDatabase['sql'];
  let stakes: FixedEntitlement;
  let vendors: VendorService;
  let ledger: MemoryLedger;
  let commerce: CommerceService;

  async function approvedVendor(userId: string): Promise<string> {
    const v = await vendors.applyAsVendor({
      userId,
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
    return v.id;
  }

  async function insertLegacySubscription(vendorId: string): Promise<{ id: string }> {
    const [row] = await sql<Array<{ id: string }>>`
      INSERT INTO market.listings (vendor_id, title, description, offer_type, asset_id, price, status)
      VALUES (
        ${vendorId},
        'Legacy sub',
        'pre-refuse leftover',
        'subscription',
        'USDT',
        '10',
        'active'
      )
      RETURNING id
    `;
    if (!row) throw new Error('legacy subscription insert returned no row');
    await vendors.claimSlot({ userId: VENDOR_USER, ref: row.id });
    return row;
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
    commerce = new CommerceService(sql, vendors, marketLedgerOver(ledger), { commissionBps: 500 });
  });

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);



  describe('purchase — Class M money path', () => {
    async function liveListing() {
      await approvedVendor(VENDOR_USER);
      return commerce.createListing({
        userId: VENDOR_USER,
        title: 'Bot pack',
        description: 'A useful bot',
        offerType: 'one_time',
        assetId: 'USDT',
        price: '100',
      });
    }







    it('refuses purchase when the buyer has insufficient funds', async () => {
      const listing = await liveListing();
      await expect(commerce.purchase({ buyerId: BUYER, listingId: listing.id, purchaseId: randomUUID() })).rejects.toMatchObject({
        code: 'market.insufficient_funds',
      });
      const [row] = await sql<Array<{ status: string; rejection_code: string | null }>>`
        SELECT status, rejection_code FROM market.purchases WHERE buyer_id = ${BUYER}
      `;
      expect(row?.status).toBe('pending');
      expect(row?.rejection_code).toBeNull();
    });





  });



  describe('Class M re-drive snapshot', () => {

    it('retains the same claim after insufficient funds and settles that key when funded', async () => {
      const listing = await (async () => {
        await approvedVendor(VENDOR_USER);
        return commerce.createListing({
          userId: VENDOR_USER,
          title: 'Bot pack',
          description: 'A useful bot',
          offerType: 'one_time',
          assetId: 'USDT',
          price: '100',
        });
      })();
      const purchaseId = randomUUID();
      await expect(commerce.purchase({ buyerId: BUYER, listingId: listing.id, purchaseId })).rejects.toMatchObject({
        code: 'market.insufficient_funds',
      });
      await ledger.post(
        recipes.deposit({
          userId: BUYER,
          assetId: 'USDT',
          amount: amt('1000'),
          rail: 'test',
          railRef: 'buyer-seed-after-insuf',
        }),
      );
      const ok = await commerce.purchase({ buyerId: BUYER, listingId: listing.id, purchaseId });
      expect(ok.status).toBe('settled');
      expect(ok.id).toBe(purchaseId);
      expect(formatAmount((await ledger.balance(userAvailable(BUYER, 'USDT'))).amount)).toBe('900');
    });
  });



  describe('second stake-await revalidation', () => {
    const STAKE_SECRET = 'market-second-stake-await-test-secret-32';

    async function startDelayedStakeServer(
      pauseOnRequest: number,
      vendorSlots = 3,
    ): Promise<{
      url: string;
      requestCount: () => number;
      paused: Promise<void>;
      resume: () => void;
      close: () => Promise<void>;
    }> {
      let requests = 0;
      let markPaused!: () => void;
      const paused = new Promise<void>((resolve) => {
        markPaused = resolve;
      });
      let releaseGate!: () => void;
      const gate = new Promise<void>((resolve) => {
        releaseGate = resolve;
      });

      const server = createServer((_req, res) => {
        requests += 1;
        const respond = () => {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ tier: { name: 'Operator', vendorSlots } }));
        };
        if (requests === pauseOnRequest) {
          markPaused();
          void gate.then(respond);
          return;
        }
        respond();
      });

      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const address = server.address();
      if (typeof address === 'string' || address === null) throw new Error('delayed stake server has no port');

      return {
        url: `http://127.0.0.1:${address.port}`,
        requestCount: () => requests,
        paused,
        resume: releaseGate,
        close: async () => {
          releaseGate();
          server.closeAllConnections();
          await new Promise<void>((resolve) => server.close(() => resolve()));
        },
      };
    }

    async function fundBuyer(railRef: string): Promise<void> {
      await ledger.post(
        recipes.deposit({
          userId: BUYER,
          assetId: 'USDT',
          amount: amt('1000'),
          rail: 'test',
          railRef,
        }),
      );
    }

    it('refuses a new purchase with no ledger post when approval is revoked during the pre-post second stake await', async () => {
      const vendorId = await approvedVendor(VENDOR_USER);
      const listing = await commerce.createListing({
        userId: VENDOR_USER,
        title: 'Bot pack',
        description: 'A useful bot',
        offerType: 'one_time',
        assetId: 'USDT',
        price: '100',
      });
      await fundBuyer('buyer-seed-4530-revoke-prepost');

      const stakeServer = await startDelayedStakeServer(4);
      try {
        const delayedVendors = new VendorService(sql, createStakeSource(stakeServer.url, STAKE_SECRET));
        const delayedCommerce = new CommerceService(sql, delayedVendors, marketLedgerOver(ledger), { commissionBps: 500 });

        const pendingPurchase = delayedCommerce.purchase({
          buyerId: BUYER,
          listingId: listing.id,
          purchaseId: randomUUID(),
        });
        await stakeServer.paused;

        await sql`UPDATE market.vendors SET status = 'suspended'::market.vendor_status WHERE id = ${vendorId}`;
        stakeServer.resume();

        await expect(pendingPurchase).rejects.toMatchObject({ code: 'market.vendor_not_approved' });
        expect(stakeServer.requestCount()).toBe(4);
        expect(ledger.journal().filter((tx) => tx.idempotencyKey.startsWith('market.purchase:'))).toHaveLength(0);
        expect(formatAmount((await ledger.balance(userAvailable(BUYER, 'USDT'))).amount)).toBe('1000');
        expect(formatAmount((await ledger.balance(userAvailable(VENDOR_USER, 'USDT'))).amount)).toBe('0');
        expect(formatAmount((await ledger.balance(houseFees('market', 'USDT'))).amount)).toBe('0');
      } finally {
        await stakeServer.close();
      }
    });

    it('refuses a new purchase before claim when vet revokes approval during the second stake await', async () => {
      const vendorId = await approvedVendor(VENDOR_USER);
      const listing = await commerce.createListing({
        userId: VENDOR_USER,
        title: 'Bot pack',
        description: 'A useful bot',
        offerType: 'one_time',
        assetId: 'USDT',
        price: '100',
      });
      await fundBuyer('buyer-seed-4530-vet-revoke');

      const stakeServer = await startDelayedStakeServer(2);
      try {
        const delayedVendors = new VendorService(sql, createStakeSource(stakeServer.url, STAKE_SECRET));
        const delayedCommerce = new CommerceService(sql, delayedVendors, marketLedgerOver(ledger), { commissionBps: 500 });

        const purchaseId = randomUUID();
        const pendingPurchase = delayedCommerce.purchase({
          buyerId: BUYER,
          listingId: listing.id,
          purchaseId,
        });
        await stakeServer.paused;

        await vendors.vet({
          vendorId,
          decision: 'suspended',
          reason: 'revoked during second stake await',
          actorId: OPERATOR,
          actorScope: MARKET_OPS_SCOPE,
        });
        stakeServer.resume();

        await expect(pendingPurchase).rejects.toMatchObject({ code: 'market.vendor_not_approved' });
        expect(stakeServer.requestCount()).toBe(2);
        const rows = await sql<Array<{ id: string }>>`SELECT id FROM market.purchases WHERE id = ${purchaseId}`;
        expect(rows).toHaveLength(0);
        expect(ledger.journal().filter((tx) => tx.idempotencyKey.startsWith('market.purchase:'))).toHaveLength(0);
        expect(formatAmount((await ledger.balance(userAvailable(BUYER, 'USDT'))).amount)).toBe('1000');
      } finally {
        await stakeServer.close();
      }
    });

    it('refuses with market.listing_slot_missing and no ledger post when the listing slot is removed during the second stake await', async () => {
      await approvedVendor(VENDOR_USER);
      const listingA = await commerce.createListing({
        userId: VENDOR_USER,
        title: 'Listing A',
        description: 'slot will be released',
        offerType: 'one_time',
        assetId: 'USDT',
        price: '100',
      });
      await commerce.createListing({
        userId: VENDOR_USER,
        title: 'Listing B',
        description: 'keeps another open slot',
        offerType: 'one_time',
        assetId: 'USDT',
        price: '100',
      });
      await fundBuyer('buyer-seed-4530-slot-removed');

      const stakeServer = await startDelayedStakeServer(4);
      try {
        const delayedVendors = new VendorService(sql, createStakeSource(stakeServer.url, STAKE_SECRET));
        const delayedCommerce = new CommerceService(sql, delayedVendors, marketLedgerOver(ledger), { commissionBps: 500 });

        const pendingPurchase = delayedCommerce.purchase({
          buyerId: BUYER,
          listingId: listingA.id,
          purchaseId: randomUUID(),
        });
        await stakeServer.paused;

        const released = await vendors.releaseSlot({ userId: VENDOR_USER, ref: listingA.id });
        expect(released.released).toBe(true);
        stakeServer.resume();

        await expect(pendingPurchase).rejects.toMatchObject({ code: 'market.listing_slot_missing' });
        expect(stakeServer.requestCount()).toBe(4);
        expect(ledger.journal().filter((tx) => tx.idempotencyKey.startsWith('market.purchase:'))).toHaveLength(0);
        expect(formatAmount((await ledger.balance(userAvailable(BUYER, 'USDT'))).amount)).toBe('1000');
      } finally {
        await stakeServer.close();
      }
    });

    it('refuses with market.slot_required and no ledger post when the sole listing slot is removed during the second stake await', async () => {
      await approvedVendor(VENDOR_USER);
      const listing = await commerce.createListing({
        userId: VENDOR_USER,
        title: 'Only listing',
        description: 'sole slot will be released',
        offerType: 'one_time',
        assetId: 'USDT',
        price: '100',
      });
      await fundBuyer('buyer-seed-4530-sole-slot-removed');

      const stakeServer = await startDelayedStakeServer(2);
      try {
        const delayedVendors = new VendorService(sql, createStakeSource(stakeServer.url, STAKE_SECRET));
        const delayedCommerce = new CommerceService(sql, delayedVendors, marketLedgerOver(ledger), { commissionBps: 500 });

        const purchaseId = randomUUID();
        const pendingPurchase = delayedCommerce.purchase({
          buyerId: BUYER,
          listingId: listing.id,
          purchaseId,
        });
        await stakeServer.paused;

        const released = await vendors.releaseSlot({ userId: VENDOR_USER, ref: listing.id });
        expect(released.released).toBe(true);
        stakeServer.resume();

        await expect(pendingPurchase).rejects.toMatchObject({ code: 'market.slot_required' });
        expect(stakeServer.requestCount()).toBe(2);
        const rows = await sql<Array<{ id: string }>>`SELECT id FROM market.purchases WHERE id = ${purchaseId}`;
        expect(rows).toHaveLength(0);
        expect(ledger.journal().filter((tx) => tx.idempotencyKey.startsWith('market.purchase:'))).toHaveLength(0);
      } finally {
        await stakeServer.close();
      }
    });

    it('drops a listing from publicListings when approval is revoked during the second stake await', async () => {
      const vendorId = await approvedVendor(VENDOR_USER);
      await commerce.createListing({
        userId: VENDOR_USER,
        title: 'Bot pack',
        description: 'A useful bot',
        offerType: 'one_time',
        assetId: 'USDT',
        price: '100',
      });

      const stakeServer = await startDelayedStakeServer(2);
      try {
        const delayedVendors = new VendorService(sql, createStakeSource(stakeServer.url, STAKE_SECRET));
        const delayedCommerce = new CommerceService(sql, delayedVendors, marketLedgerOver(ledger), { commissionBps: 500 });

        const read = delayedCommerce.publicListings({ limit: 50 });
        await stakeServer.paused;

        await sql`UPDATE market.vendors SET status = 'suspended'::market.vendor_status WHERE id = ${vendorId}`;
        stakeServer.resume();

        await expect(read).resolves.toEqual([]);
        expect(stakeServer.requestCount()).toBe(2);
      } finally {
        await stakeServer.close();
      }
    });

    it('still succeeds when eligibility is unchanged across the paused second stake await, and preserves an already settled purchase after a later revocation', async () => {
      const vendorId = await approvedVendor(VENDOR_USER);
      const listing = await commerce.createListing({
        userId: VENDOR_USER,
        title: 'Bot pack',
        description: 'A useful bot',
        offerType: 'one_time',
        assetId: 'USDT',
        price: '100',
      });
      await fundBuyer('buyer-seed-4530-unchanged-and-prior');

      const firstId = randomUUID();
      const firstServer = await startDelayedStakeServer(4);
      let firstSettled;
      try {
        const delayedVendors = new VendorService(sql, createStakeSource(firstServer.url, STAKE_SECRET));
        const delayedCommerce = new CommerceService(sql, delayedVendors, marketLedgerOver(ledger), { commissionBps: 500 });

        const pendingFirst = delayedCommerce.purchase({
          buyerId: BUYER,
          listingId: listing.id,
          purchaseId: firstId,
        });
        await firstServer.paused;
        firstServer.resume();

        firstSettled = await pendingFirst;
        expect(firstSettled.status).toBe('settled');
        expect(firstSettled.price).toBe('100');
        expect(firstSettled.commissionBps).toBe(500);
        expect(firstSettled.ledgerTxId).toBeTruthy();
        expect(firstServer.requestCount()).toBe(4);
      } finally {
        await firstServer.close();
      }

      const secondServer = await startDelayedStakeServer(2);
      try {
        const delayedVendors = new VendorService(sql, createStakeSource(secondServer.url, STAKE_SECRET));
        const delayedCommerce = new CommerceService(sql, delayedVendors, marketLedgerOver(ledger), { commissionBps: 500 });

        const pendingSecond = delayedCommerce.purchase({
          buyerId: BUYER,
          listingId: listing.id,
          purchaseId: randomUUID(),
        });
        await secondServer.paused;
        await vendors.vet({
          vendorId,
          decision: 'suspended',
          reason: 'revoked after prior settled payment',
          actorId: OPERATOR,
          actorScope: MARKET_OPS_SCOPE,
        });
        secondServer.resume();

        await expect(pendingSecond).rejects.toMatchObject({ code: 'market.vendor_not_approved' });

        const replay = await delayedCommerce.purchase({
          buyerId: BUYER,
          listingId: listing.id,
          purchaseId: firstId,
        });
        expect(replay).toMatchObject({
          id: firstId,
          status: 'settled',
          ledgerTxId: firstSettled.ledgerTxId,
          price: '100',
          commissionBps: 500,
        });
        expect(ledger.journal().filter((tx) => tx.idempotencyKey.startsWith('market.purchase:'))).toHaveLength(1);
        expect(formatAmount((await ledger.balance(userAvailable(BUYER, 'USDT'))).amount)).toBe('900');
        expect(formatAmount((await ledger.balance(userAvailable(VENDOR_USER, 'USDT'))).amount)).toBe('95');
        expect(formatAmount((await ledger.balance(houseFees('market', 'USDT'))).amount)).toBe('5');
      } finally {
        await secondServer.close();
      }
    });
  });
});
