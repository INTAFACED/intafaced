import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryLedger, parseAmount, recipes } from '@intafaced/ledger-client';
import { describe, expect, it, vi } from 'vitest';
import { VendorService } from '../vendor-service.js';
import { CommerceService } from './commerce-service.js';
import { marketLedgerOver } from '../ledger-client.js';

const directory = new URL('../../drizzle/', import.meta.url);
const read = (name: string) => readFileSync(new URL(name, directory), 'utf8');
const baseline = readdirSync(directory)
  .filter((name) => /^000[0-4]_.*\.sql$/.test(name) && !name.endsWith('.down.sql'))
  .sort()
  .map(read);
const recovered = ['0005_market_purchase_status_lock.sql', '0006_market_purchase_snapshot.sql', '0007_market_purchase_access_window.sql'];
// The purchase path runs on today's purchase schema: the safeguards above plus the held purchase (MC-market-02).
const current = [...recovered, '20261029213109_market_purchase_hold.sql'];
const url = process.env.TEST_DATABASE_URL?.trim();
if (!url) throw new Error('Purchase upgrade tests require an isolated TEST_DATABASE_URL');

async function fixture(): Promise<{ db: TestDatabase; purchaseId: string }> {
  const db = await createTestDatabase({ service: 'market', url, migrations: baseline });
  const vendor = randomUUID();
  const listing = randomUUID();
  const purchaseId = randomUUID();
  const vendorUser = randomUUID();
  try {
    await db.sql`INSERT INTO market.vendors (id, user_id, display_name, description, status) VALUES (${vendor}, ${vendorUser}, 'Fixture', 'Native upgrade', 'approved')`;
    await db.sql`INSERT INTO market.listings (id, vendor_id, title, description, offer_type, asset_id, price, period_seconds) VALUES (${listing}, ${vendor}, 'Feed', 'Hourly', 'subscription', 'USDT', 10, 3600)`;
    await db.sql`INSERT INTO market.purchases (id, listing_id, buyer_id, vendor_id, vendor_user_id, asset_id, price, commission_bps, status, ledger_tx_id, settled_at, access_until) VALUES (${purchaseId}, ${listing}, ${randomUUID()}, ${vendor}, ${vendorUser}, 'USDT', 10, 500, 'settled', ${randomUUID()}, '2026-01-01T00:00:00Z', '2026-01-01T01:00:00Z')`;
    return { db, purchaseId };
  } catch (err) {
    await db.drop();
    throw err;
  }
}

async function snapshot(db: TestDatabase, id: string) {
  const [row] = await db.sql`SELECT to_jsonb(p) AS row FROM market.purchases p WHERE id = ${id}`;
  return row!.row as Record<string, unknown>;
}

async function commerceFixture() {
  const { db } = await fixture();
  try {
    for (const name of current)
      await db.sql.begin(async (tx) => {
        await tx.unsafe(read(name));
      });
    const [listing] = await db.sql<Array<{ id: string; vendor_id: string }>>`SELECT id, vendor_id FROM market.listings`;
    await db.sql`INSERT INTO market.vendor_slots (vendor_id, ref) VALUES (${listing!.vendor_id}, ${listing!.id})`;
    const buyer = randomUUID();
    const ledger = new MemoryLedger();
    await ledger.post(recipes.deposit({ userId: buyer, assetId: 'USDT', amount: parseAmount('100'), rail: 'test', railRef: randomUUID() }));
    const vendors = new VendorService(db.sql, { entitlementOf: async () => ({ tierName: 'fixture', vendorSlots: 1 }) });
    const commerce = new CommerceService(db.sql, vendors, marketLedgerOver(ledger), {
      commissionBps: 500,
      now: () => new Date('2026-10-11T00:00:00Z'),
    });
    return { db, listingId: listing!.id, buyer, ledger, commerce };
  } catch (err) {
    await db.drop();
    throw err;
  }
}

describe('purchase safeguards upgrade the populated public schema', () => {
  it('refuses losing a known pending period and re-drives the original claim after refusal', async () => {
    const { db, listingId, buyer, commerce, ledger } = await commerceFixture();
    const purchaseId = randomUUID();
    const post = vi.spyOn(ledger, 'post').mockRejectedValueOnce(new Error('claim retained before payment'));
    try {
      await expect(commerce.purchase({ buyerId: buyer, listingId, purchaseId })).rejects.toThrow('claim retained');
      post.mockRestore();
      await db.sql`UPDATE market.listings SET period_seconds = 7200 WHERE id = ${listingId}`;
      const original = await snapshot(db, purchaseId);
      expect(original.period_seconds).toBe(3600);
      await expect(
        db.sql.begin(async (tx) => {
          await tx.unsafe(read('0007_market_purchase_access_window.down.sql'));
        }),
      ).rejects.toMatchObject({ code: '23514' });
      expect(await snapshot(db, purchaseId)).toEqual(original);
      expect(await ledger.getTxByKey(`market.purchase:${purchaseId}`)).toBeNull();
      const paid = await commerce.purchase({ buyerId: buyer, listingId, purchaseId });
      expect(paid).toMatchObject({ status: 'settled', periodSeconds: 3600, accessUntil: '2026-10-11T01:00:00.000Z' });
    } finally {
      post.mockRestore();
      await db.drop();
    }
  });
});
