import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import {
  LedgerError,
  MemoryLedger,
  formatAmount,
  marketPurchaseEscrowAccount,
  parseAmount,
  recipes,
  userAvailable,
  type AccountRef,
} from '@intafaced/ledger-client';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MARKET_OPS_SCOPE, VendorService } from '../vendor-service.js';
import type { SlotEntitlementSource, VendorEntitlement } from '../stake-source.js';
import { CommerceService } from './commerce-service.js';
import type { PurchaseHoldConfig } from './held-purchase.js';
import { marketLedgerOver } from '../ledger-client.js';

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
  let sweepErrors: Array<{ purchaseId: string; err: unknown }>;

  const service = (hold: PurchaseHoldConfig | undefined, clock: () => Date = () => now) =>
    new CommerceService(sql, vendors, marketLedgerOver(ledger), {
      commissionBps: 500,
      hold,
      now: clock,
      onSweepError: (purchaseId, err) => sweepErrors.push({ purchaseId, err }),
    });

  const balance = async (account: AccountRef) => formatAmount((await ledger.balance(account)).amount);
  const buyer = () => balance(userAvailable(BUYER, 'USDT'));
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

  async function held(listingId: string, commerce = service(ON)) {
    const purchaseId = randomUUID();
    const purchase = await commerce.purchase({ buyerId: BUYER, listingId, purchaseId });
    expect(purchase.status).toBe('held');
    return purchase;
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
    sweepErrors = [];
    const vendor = await vendors.applyAsVendor({ userId: SELLER, displayName: 'TEST seller', description: 'TEST' });
    await vendors.vet({ vendorId: vendor.id, decision: 'approved', reason: 'TEST', actorId: OPERATOR, actorScope: MARKET_OPS_SCOPE });
    await fund(BUYER, '100');
  });

  afterAll(async () => {
    await db?.drop();
  }, 30_000);

  describe('the owner switch', () => {
    it('a claimed purchase keeps its flow when the switch changes before its retry', async () => {
      const listingId = await listing();
      const poor = randomUUID();
      const spend = vi.spyOn(ledger, 'post').mockRejectedValueOnce(new LedgerError('Insufficient USDT', 'ledger.insufficient_funds'));
      await expect(service(ON).purchase({ buyerId: BUYER, listingId, purchaseId: poor })).rejects.toMatchObject({
        code: 'market.insufficient_funds',
      });
      spend.mockRestore();
      expect(
        await service({ on: false, refundWindowSeconds: null, releaseSweepSeconds: null }).purchase({
          buyerId: BUYER,
          listingId,
          purchaseId: poor,
        }),
      ).toMatchObject({
        status: 'held',
        flow: 'hold',
        refundWindowSeconds: WINDOW,
      });
      const plain = randomUUID();
      const fail = vi.spyOn(ledger, 'post').mockRejectedValueOnce(new Error('ledger down'));
      await expect(
        service({ on: false, refundWindowSeconds: null, releaseSweepSeconds: null }).purchase({
          buyerId: BUYER,
          listingId,
          purchaseId: plain,
        }),
      ).rejects.toThrow('ledger down');
      fail.mockRestore();
      expect(await service(ON).purchase({ buyerId: BUYER, listingId, purchaseId: plain })).toMatchObject({
        status: 'settled',
        flow: 'pay',
      });
    });
  });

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

  describe('release', () => {
    // Catches: a wrong seller, amount or commission, a second payment, or both a refund and a release on one purchase.
    it('pays a held purchase back whole or to its seller less the commission, once, and never both', async () => {
      const seller = () => balance(userAvailable(SELLER, 'USDT'));
      const listingId = await listing();
      const refunded = await held(listingId);
      const released = await held(listingId);
      expect([await buyer(), await seller()]).toEqual(['80', '0']);

      await expect(service(ON).held.requestRefund({ buyerId: SELLER, purchaseId: refunded.id })).rejects.toMatchObject({
        code: 'market.purchase_not_found',
      });
      await expect(service(ON).held.refund({ sellerUserId: BUYER, purchaseId: refunded.id })).rejects.toMatchObject({
        code: 'market.refund_forbidden',
      });
      await service(ON).held.requestRefund({ buyerId: BUYER, purchaseId: refunded.id });
      const refund = () => service(ON).held.refund({ sellerUserId: SELLER, purchaseId: refunded.id });
      expect((await Promise.all([refund(), refund()])).map((p) => p.status)).toEqual(['refunded', 'refunded']);
      expect([await buyer(), await seller(), await pot(refunded.id)]).toEqual(['90', '0', '0']);

      expect(await service(ON).held.sweep()).toEqual({ released: 0, refunded: 0, failed: 0 });
      later(WINDOW);
      expect(await service(ON).held.sweep()).toEqual({ released: 1, refunded: 0, failed: 0 });
      expect(await service(ON).held.sweep()).toEqual({ released: 0, refunded: 0, failed: 0 });
      expect([await buyer(), await seller(), await pot(released.id)]).toEqual(['90', '9.5', '0']);
    });

    it("a pot short of the price is reported as market.held_pot_short, never as the buyer's balance", async () => {
      const listingId = await listing();
      const released = await held(listingId);
      const refunded = await held(listingId);
      const short = () => new LedgerError('Insufficient USDT', 'ledger.insufficient_funds');
      const refuse = vi.spyOn(ledger, 'post').mockRejectedValueOnce(short());
      await expect(service(ON).held.refund({ sellerUserId: SELLER, purchaseId: refunded.id })).rejects.toMatchObject({
        code: 'market.held_pot_short',
      });
      refuse.mockRestore();
      later(WINDOW);
      const refuseAgain = vi.spyOn(ledger, 'post').mockRejectedValue(short());
      expect(await service(ON).held.sweep()).toEqual({ released: 0, refunded: 0, failed: 2 });
      refuseAgain.mockRestore();
      expect(sweepErrors.map((e) => (e.err as { code?: string }).code)).toEqual(['market.held_pot_short', 'market.held_pot_short']);
      expect([await pot(released.id), await pot(refunded.id), await buyer()]).toEqual(['10', '10', '80']);
    });
  });
});
