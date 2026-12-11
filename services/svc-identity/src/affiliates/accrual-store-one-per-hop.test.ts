import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { postgresAvailable, rewriteSchemaSql } from '@intafaced/db';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { MemoryAccrualStore, SqlAccrualStore, type AccrualStore } from './accrual-store.js';
import { accrueCommission } from './commission.js';

// One fee event earns one commission per hop. A fee reported again after a referrer rebind keeps the hop's
// first beneficiary (a rebind changes the relationship from now on); a hop a crashed save never stored is still filled.

const PAYER = '11111111-1111-4111-8111-111111111111';
const OLD_REF = '22222222-2222-4222-8222-222222222222';
const NEW_REF = '33333333-3333-4333-8333-333333333333';
const GRAND = '44444444-4444-4444-8444-444444444444';
const TIERS = [
  { hop: 0, rate: '0.130' },
  { hop: 1, rate: '0.07' },
];

function rowsFor(parent: ReadonlyMap<string, string>) {
  return accrueCommission({
    fee: {
      feeEventId: 'pay.settle:9938',
      userId: PAYER,
      feeAmount: '100',
      asset: 'USDT',
      sourceModule: 'pay',
      at: new Date('2026-11-30T00:00:00.000Z'),
    },
    parent,
    tiers: TIERS,
  });
}

function contract(name: string, make: () => Promise<AccrualStore>) {
  describe(`${name}: one commission per fee event per hop (#9938)`, () => {
    it('a redelivery after a referrer rebind stores no second hop-0 row; the first referrer keeps it', async () => {
      const store = await make();
      expect(await store.saveRows(rowsFor(new Map([[PAYER, OLD_REF]])))).toBe(1);
      expect(await store.saveRows(rowsFor(new Map([[PAYER, NEW_REF]])))).toBe(0);
      const stored = await store.listByFeeEvent('pay.settle:9938');
      expect(stored.map((r) => [r.hop, r.beneficiaryId, r.commissionAmount])).toEqual([[0, OLD_REF, '13']]);
    });

    it('a redelivery after a save that stored only hop 0 fills hop 1, and pays hop 0 once', async () => {
      const store = await make();
      const full = rowsFor(
        new Map([
          [PAYER, OLD_REF],
          [OLD_REF, GRAND],
        ]),
      );
      expect(full.map((r) => r.hop)).toEqual([0, 1]);
      expect(await store.saveRows(full.slice(0, 1))).toBe(1);
      expect(await store.saveRows(full)).toBe(1);
      const stored = await store.listByFeeEvent('pay.settle:9938');
      expect(stored.map((r) => [r.hop, r.beneficiaryId, r.commissionAmount])).toEqual([
        [0, OLD_REF, '13'],
        [1, GRAND, '7'],
      ]);
    });

    it('a redelivery after a cross-hop referrer rebind stays idempotent when incoming hops are already stored (#12688)', async () => {
      const store = await make();
      const initial = rowsFor(
        new Map([
          [PAYER, OLD_REF],
          [OLD_REF, NEW_REF],
        ]),
      );
      expect(await store.saveRows(initial)).toBe(2);

      const rebound = rowsFor(
        new Map([
          [PAYER, NEW_REF],
          [NEW_REF, GRAND],
        ]),
      );
      const outcome = await store.saveRows(rebound).then(
        (inserted) => ({ ok: true as const, inserted }),
        (err: unknown) => ({ ok: false as const, code: (err as { code?: string })?.code }),
      );
      expect(outcome).toEqual({ ok: true, inserted: 0 });

      const stored = await store.listByFeeEvent('pay.settle:9938');
      expect(stored.map((r) => [r.hop, r.beneficiaryId, r.commissionAmount])).toEqual([
        [0, OLD_REF, '13'],
        [1, NEW_REF, '7'],
      ]);
    });

    it('a redelivery after a partial save still refuses inserting a new hop for an already-stored beneficiary (#12688)', async () => {
      const store = await make();
      expect(await store.saveRows(rowsFor(new Map([[PAYER, OLD_REF]])))).toBe(1);

      const reboundToExistingAtHop1 = rowsFor(
        new Map([
          [PAYER, NEW_REF],
          [NEW_REF, OLD_REF],
        ]),
      );
      await expect(store.saveRows(reboundToExistingAtHop1)).rejects.toMatchObject({
        code: 'affiliate.accrual.conflict',
      });

      const stored = await store.listByFeeEvent('pay.settle:9938');
      expect(stored.map((r) => [r.hop, r.beneficiaryId, r.commissionAmount])).toEqual([[0, OLD_REF, '13']]);
    });
  });
}

contract('MemoryAccrualStore', async () => new MemoryAccrualStore());

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
const drizzleDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzleDir, f), 'utf8'));

if (!(await postgresAvailable(URL))) {
  describe.skip('SqlAccrualStore one per hop (Postgres unavailable)', () => {
    it('skipped', () => undefined);
  });
} else {
  const db = await createTestDb({
    service: 'identity',
    url: URL,
    migrations: migrations.map((body) => (schema: string) => rewriteSchemaSql(body, 'identity', schema)),
  });
  beforeEach(async () => {
    await db.truncateAll();
  });
  afterAll(async () => {
    await db.drop();
  });
  contract('SqlAccrualStore', async () => new SqlAccrualStore(db.sql));
}
