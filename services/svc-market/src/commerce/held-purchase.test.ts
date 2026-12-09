import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import {
  MemoryLedger,
  formatAmount,
  houseFees,
  marketPurchaseEscrowAccount,
  parseAmount,
  recipes,
  userAvailable,
  type AccountRef,
} from '@intafaced/ledger-client';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MARKET_OPS_SCOPE, VendorService } from '../vendor-service.js';
import type { SlotEntitlementSource, VendorEntitlement } from '../stake-source.js';
import type { AffiliateMarketFeeLeg } from '../affiliate-accrue.js';
import { CommerceService } from './commerce-service.js';
import type { PurchaseHoldConfig } from './held-purchase.js';
import { marketLedgerOver } from '../ledger-client.js';

/**
 * MC-market-02 (J-more-catalogue-02 #4 to #6): a purchase held until its refund window ends, then released to the seller
 * or refunded to the buyer, exactly once. Postgres-backed (TEST_DATABASE_URL, a `*_test` admin URL) with the in-memory
 * ledger, so each step reads real balances: the buyer's, the purchase's pot, the seller's and the house's.
 */

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');
const migrationFiles = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort();
const url = process.env.TEST_DATABASE_URL?.trim();
if (!url) throw new Error('Held purchase tests require an isolated TEST_DATABASE_URL');

const SELLER = '11111111-1111-4111-8111-111111111111';
const BUYER = '22222222-2222-4222-8222-222222222222';
const OPERATOR = '33333333-3333-4333-8333-333333333333';
const WINDOW = 3600;
const START = new Date('2026-10-30T00:00:00.000Z');
const SWEEP = 5;
const ON: PurchaseHoldConfig = { on: true, refundWindowSeconds: WINDOW, releaseSweepSeconds: SWEEP, refundPolicy: 'seller_full' };

class FixedEntitlement implements SlotEntitlementSource {
  async entitlementOf(): Promise<VendorEntitlement> {
    return { tierName: 'Operator', vendorSlots: 10 };
  }
}

describe('market held purchase (MC-market-02)', () => {
  let db: TestDatabase | undefined;
  let sql!: TestDatabase['sql'];
  let vendors: VendorService;
  let ledger: MemoryLedger;
  let now: Date;
  let accrue: ReturnType<typeof vi.fn<(leg: AffiliateMarketFeeLeg) => Promise<void>>>;
  let payout: ReturnType<typeof vi.fn<(feeEventId: string) => Promise<void>>>;
  let sweepErrors: Array<{ purchaseId: string; err: unknown }>;

  const service = (hold: PurchaseHoldConfig | undefined, clock: () => Date = () => now) =>
    new CommerceService(sql, vendors, marketLedgerOver(ledger), {
      commissionBps: 500,
      hold,
      now: clock,
      affiliateAccrue: { accrueMarketFee: accrue },
      affiliatePayout: { payoutMarketFee: payout },
      onSweepError: (purchaseId, err) => sweepErrors.push({ purchaseId, err }),
    });

  const balance = async (account: AccountRef) => formatAmount((await ledger.balance(account)).amount);
  const buyer = () => balance(userAvailable(BUYER, 'USDT'));
  const seller = () => balance(userAvailable(SELLER, 'USDT'));
  const house = () => balance(houseFees('market', 'USDT'));
  const pot = (purchaseId: string) => balance(marketPurchaseEscrowAccount(BUYER, 'USDT', purchaseId));
  const later = (seconds: number) => {
    now = new Date(now.getTime() + seconds * 1000);
  };

  async function fund(userId: string, amount: string): Promise<void> {
    await ledger.post(recipes.deposit({ userId, assetId: 'USDT', amount: parseAmount(amount), rail: 'test', railRef: randomUUID() }));
  }

  async function listing(opts: { offerType?: 'one_time' | 'subscription'; price?: string } = {}): Promise<string> {
    const offerType = opts.offerType ?? 'one_time';
    const created = await service(undefined).createListing({
      userId: SELLER,
      title: `TEST ${offerType}`,
      description: 'TEST listing',
      offerType,
      assetId: 'USDT',
      price: opts.price ?? '10',
      ...(offerType === 'subscription' ? { periodSeconds: 30 * 86_400 } : {}),
    });
    return created.id;
  }

  async function rows(purchaseId: string): Promise<number> {
    const [row] = await sql<Array<{ n: string }>>`SELECT count(*)::text AS n FROM market.purchases WHERE id = ${purchaseId}`;
    return Number(row!.n);
  }

  async function held(listingId: string, commerce = service(ON)) {
    const purchaseId = randomUUID();
    const purchase = await commerce.purchase({ buyerId: BUYER, listingId, purchaseId });
    expect(purchase.status).toBe('held');
    return purchase;
  }

  async function sqlState(run: () => Promise<unknown>): Promise<string | undefined> {
    try {
      await run();
    } catch (err) {
      return (err as { code?: string }).code;
    }
    return undefined;
  }

  beforeAll(async () => {
    db = await createTestDatabase({
      service: 'market',
      url: url!,
      migrations: migrationFiles.map((f) => readFileSync(join(drizzle, f), 'utf8')),
    });
    sql = db.sql;
  }, 120_000);

  beforeEach(async () => {
    await sql`
      TRUNCATE market.subscription_state, market.purchases, market.listings, market.vendor_slots,
               market.vendor_status_events, market.vendors
      RESTART IDENTITY CASCADE
    `;
    vendors = new VendorService(sql, new FixedEntitlement());
    ledger = new MemoryLedger();
    now = START;
    accrue = vi.fn<(leg: AffiliateMarketFeeLeg) => Promise<void>>(async () => undefined);
    payout = vi.fn<(feeEventId: string) => Promise<void>>(async () => undefined);
    sweepErrors = [];
    const vendor = await vendors.applyAsVendor({ userId: SELLER, displayName: 'TEST seller', description: 'TEST' });
    await vendors.vet({ vendorId: vendor.id, decision: 'approved', reason: 'TEST', actorId: OPERATOR, actorScope: MARKET_OPS_SCOPE });
    await fund(BUYER, '100');
  });

  afterAll(async () => {
    await db?.drop();
  }, 30_000);

  describe('refund', () => {
    it('refuses a pay-through purchase, an expired window and a released purchase (market.refund_not_held)', async () => {
      const listingId = await listing();
      const paid = await service(undefined).purchase({ buyerId: BUYER, listingId, purchaseId: randomUUID() });
      await expect(service(ON).held.refund({ sellerUserId: SELLER, purchaseId: paid.id })).rejects.toMatchObject({
        code: 'market.refund_not_held',
      });
      const purchase = await held(listingId);
      later(WINDOW);
      await expect(service(ON).held.refund({ sellerUserId: SELLER, purchaseId: purchase.id })).rejects.toMatchObject({
        code: 'market.refund_not_held',
      });
      await service(ON).held.sweep();
      await expect(service(ON).held.refund({ sellerUserId: SELLER, purchaseId: purchase.id })).rejects.toMatchObject({
        code: 'market.refund_not_held',
      });
      expect(await ledger.getTxByKey(`market:refund:${purchase.id}:1`)).toBeNull();
    });
  });
});
