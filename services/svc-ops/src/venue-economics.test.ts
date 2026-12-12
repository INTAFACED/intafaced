import { describe, expect, it } from 'vitest';
import { asAssetId } from '@intafaced/contracts/asset-id';
import postgres from 'postgres';
import { createTestDatabase } from '@intafaced/db';
import { OPS_COST_CATEGORIES } from '@intafaced/contracts';
import { OPS_IDEMPOTENCY_CONFLICT, OPS_WAREHOUSE_UNWIRED } from './codes.js';
import { migrateOutreach } from './db/migrate.js';
import { costFingerprint, createMemoryVenueCostStore, createPgVenueCostStore, type VenueCostStore } from './venue-cost-store.js';
import type { FeeRevenueRead } from './fee-revenue-client.js';
import { composeVenueEconomics, subtractCosts } from './venue-economics.js';

describe('net per asset from ledger fee revenue', () => {
  const fees = (...assets: Array<[string, string, string] | [string, string, string, string, string]>): FeeRevenueRead => ({
    ok: true,
    value: {
      from: '2026-10-01T00:00:00.000Z',
      to: '2026-11-01T00:00:00.000Z',
      assets: assets.map(([assetId, earned, returned, venueId, collected]) => ({
        venueId: venueId ?? null,
        assetId: asAssetId(assetId),
        earned,
        returned,
        net: subtractCosts(earned, returned),
        collected: collected ?? null,
      })),
    },
  });
  const unwired = { ok: false as const, code: OPS_WAREHOUSE_UNWIRED, message: 'unwired' };
  const entry = (category: (typeof OPS_COST_CATEGORIES)[number], amount: string, asset = 'USD') => ({
    key: `venue-cost:2026-10:${category}:1`,
    period: '2026-10',
    category,
    version: 1,
    amount,
    asset,
    sourceNote: 'TEST',
    enteredBy: 'a',
    approverId: 'b',
    enteredAt: '2026-10-20T00:00:00.000Z',
  });
  const all = (amount: string) => OPS_COST_CATEGORIES.map((c) => entry(c, amount));

  it('works the net per asset when the ledger answered and all seven lines are in, negative included', () => {
    const report = composeVenueEconomics('t', '2026-10', unwired, all('1.5'), fees(['USD', '20.25', '0.25'], ['BTC', '0.001', '0']));
    expect(report.feeRevenue).toEqual({
      status: 'ok',
      assets: [
        { venueId: null, assetId: asAssetId('USD'), earned: '20.25', returned: '0.25', net: '20', collected: null },
        { venueId: null, assetId: asAssetId('BTC'), earned: '0.001', returned: '0', net: '0.001', collected: null },
      ],
    });
    expect(report.net).toEqual({
      status: 'ok',
      byAsset: [
        { asset: 'BTC', revenue: '0.001', costs: '0', net: '0.001' },
        { asset: 'USD', revenue: '20', costs: '10.5', net: '9.5' },
      ],
    });
    const loss = composeVenueEconomics('t', '2026-10', unwired, all('4'), fees(['USD', '20', '0']));
    expect(loss.net).toEqual({ status: 'ok', byAsset: [{ asset: 'USD', revenue: '20', costs: '28', net: '-8' }] });
  });
});

function storeContract(name: string, open: () => Promise<{ store: VenueCostStore; close: () => Promise<void> }>) {
  describe(name, () => {
    const fields = (amount: string, category: 'custody' | 'data' = 'custody') => ({
      period: '2026-10',
      category,
      amount,
      asset: 'USD',
      sourceNote: 'TEST',
    });
    const actors = { enteredBy: 'a', approverId: 'b', enteredAt: '2026-10-20T00:00:00.000Z' };

    it('versions per period and category, replays a key, conflicts a changed body', async () => {
      const { store, close } = await open();
      try {
        const fp1 = costFingerprint({ n: 1 });
        expect(await store.find('cost-key-0001', fp1)).toBeNull();
        const v1 = await store.append('cost-key-0001', fp1, fields('1.5'), actors);
        expect(v1).toMatchObject({ version: 1, amount: '1.5', key: 'venue-cost:2026-10:custody:1' });
        expect(await store.append('cost-key-0001', fp1, fields('1.5'), actors)).toEqual(v1);
        await expect(store.find('cost-key-0001', costFingerprint({ n: 2 }))).rejects.toMatchObject({ code: OPS_IDEMPOTENCY_CONFLICT });
        const v2 = await store.append('cost-key-0002', costFingerprint({ n: 2 }), fields('2'), actors);
        expect(v2.version).toBe(2);
        const other = await store.append('cost-key-0003', costFingerprint({ n: 3 }), fields('9', 'data'), actors);
        expect(other.version).toBe(1);
        expect((await store.list('2026-10')).map((e) => `${e.category}:${e.version}`)).toEqual(['custody:1', 'custody:2', 'data:1']);
        expect(await store.list('2026-09')).toEqual([]);
      } finally {
        await close();
      }
    });

    it('gives racing writers distinct versions', async () => {
      const { store, close } = await open();
      try {
        const rows = await Promise.all(
          [1, 2, 3, 4].map((n) => store.append(`race-key-000${n}`, costFingerprint({ n }), fields(String(n)), actors)),
        );
        expect(rows.map((r) => r.version).sort()).toEqual([1, 2, 3, 4]);
      } finally {
        await close();
      }
    });
  });
}

storeContract('memory venue cost store', async () => ({ store: createMemoryVenueCostStore(), close: async () => undefined }));

describe.runIf(Boolean(process.env.TEST_DATABASE_URL))('durable venue costs on real PostgreSQL', () => {
  const open = async () => {
    const database = await createTestDatabase({ service: 'ops' });
    const sql = postgres(database.url, { max: 6, onnotice: () => undefined });
    await migrateOutreach(sql);
    return {
      sql,
      store: createPgVenueCostStore(sql),
      close: async () => {
        await sql.end();
        await database.drop();
      },
    };
  };
  storeContract('postgres venue cost store', open);

  it('refuses to change or delete an entry, a negative amount and an unknown category', async () => {
    const { sql, store, close } = await open();
    try {
      await store.append(
        'cost-key-0001',
        costFingerprint({}),
        { period: '2026-10', category: 'data', amount: '1', asset: 'USD', sourceNote: 'TEST' },
        {
          enteredBy: 'a',
          approverId: 'b',
          enteredAt: '2026-10-20T00:00:00.000Z',
        },
      );
      await expect(sql`UPDATE ops.venue_cost_entries SET source_note='x'`).rejects.toThrow(/venue_cost_entry_immutable/);
      await expect(sql`DELETE FROM ops.venue_cost_entries`).rejects.toThrow(/venue_cost_entry_immutable/);
      await expect(
        sql`INSERT INTO ops.venue_cost_entries (idempotency_key,fingerprint,period,category,version,amount,asset,source_note,entered_by,approver_id)
          VALUES ('cost-key-0009',${costFingerprint({})},'2026-10','data',2,-1,'USD','x','a','b')`,
      ).rejects.toThrow();
      await expect(
        sql`INSERT INTO ops.venue_cost_entries (idempotency_key,fingerprint,period,category,version,amount,asset,source_note,entered_by,approver_id)
          VALUES ('cost-key-0010',${costFingerprint({})},'2026-10','rent',1,1,'USD','x','a','b')`,
      ).rejects.toThrow();
    } finally {
      await close();
    }
  });
});
