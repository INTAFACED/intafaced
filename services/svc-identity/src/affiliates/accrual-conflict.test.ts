import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { serviceAuthHeadersForBody } from '@intafaced/contracts/service-auth';
import { postgresAvailable, rewriteSchemaSql } from '@intafaced/db';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { MemoryAccrualStore, SqlAccrualStore, type AccrualStore } from './accrual-store.js';
import type { CommissionRow } from './commission.js';
import type { AccrualTierLaw } from './commission-rate-law.js';
import { AFFILIATE_PRODUCER_PATH, registerAffiliateProducerAccrue } from './producer-accrue.js';

const SECRET = 'test-internal-service-secret-32ch!!';
const PAYER = '00000000-0000-4000-8000-00000000000a';
const OTHER_PAYER = '00000000-0000-4000-8000-00000000000e';
const HOP0 = '00000000-0000-4000-8000-00000000000b';
const HOP1 = '00000000-0000-4000-8000-00000000000c';
const FEE = 'fee-evt-receipt-proof-4545';
const ASSET = 'USDT';

const PUBLISHED: AccrualTierLaw = {
  published: true,
  tiers: [
    { hop: 0, rate: '0.130' },
    { hop: 1, rate: '0.07' },
  ],
};

function row(over: Partial<CommissionRow> = {}): CommissionRow {
  return {
    feeEventId: FEE,
    beneficiaryId: HOP0,
    payerId: PAYER,
    hop: 0,
    rate: '0.130',
    feeAmount: '100',
    commissionAmount: '13',
    asset: ASSET,
    accruedAt: new Date('2026-12-01T00:00:00.000Z'),
    sourceModule: 'trade',
    ...over,
  };
}

function signedProducerPost(path: string, body: unknown, service = 'svc-trade') {
  const payload = JSON.stringify(body);
  return {
    method: 'POST' as const,
    url: path,
    headers: { ...serviceAuthHeadersForBody(service, SECRET, payload), 'content-type': 'application/json' },
    payload,
  };
}

function accrualConflictContract(name: string, make: () => Promise<AccrualStore>, onEach?: () => Promise<void>) {
  describe(`${name}: conflicting durable accrual terms (#4545)`, () => {
    if (onEach) {
      beforeEach(async () => {
        await onEach();
      });
    }

    it('refuses conflicting feeAmount / commissionAmount on the same feeEventId and preserves original immutable terms', async () => {
      const store = await make();
      const original = row({ feeAmount: '100', rate: '0.130', commissionAmount: '13' });
      expect(await store.saveRows([original])).toBe(1);

      const corrected = row({ feeAmount: '200', rate: '0.130', commissionAmount: '26' });
      await expect(store.saveRows([corrected])).rejects.toMatchObject({ code: 'affiliate.accrual.conflict' });

      const stored = await store.listByFeeEvent(FEE);
      expect(stored).toHaveLength(1);
      expect(stored[0]).toMatchObject({ feeAmount: '100', commissionAmount: '13', beneficiaryId: HOP0 });
    });

    it('refuses a second hop whose asset, payerId, feeAmount, or sourceModule conflicts with stored rows', async () => {
      const store = await make();
      expect(await store.saveRows([row({ hop: 0, beneficiaryId: HOP0, asset: 'USDT', sourceModule: 'trade' })])).toBe(1);

      await expect(
        store.saveRows([row({ hop: 1, beneficiaryId: HOP1, rate: '0.07', commissionAmount: '7', asset: 'USDC' })]),
      ).rejects.toMatchObject({ code: 'affiliate.accrual.conflict' });
      await expect(
        store.saveRows([row({ hop: 1, beneficiaryId: HOP1, rate: '0.07', commissionAmount: '7', sourceModule: 'pay' })]),
      ).rejects.toMatchObject({ code: 'affiliate.accrual.conflict' });
      await expect(
        store.saveRows([row({ hop: 1, beneficiaryId: HOP1, rate: '0.07', commissionAmount: '7', payerId: OTHER_PAYER })]),
      ).rejects.toMatchObject({ code: 'affiliate.accrual.conflict' });

      expect(await store.listByFeeEvent(FEE)).toHaveLength(1);
    });

    it('refuses saving the same beneficiary at two hops on one feeEventId', async () => {
      const store = await make();
      expect(await store.saveRows([row({ hop: 0, beneficiaryId: HOP0 })])).toBe(1);
      await expect(store.saveRows([row({ hop: 1, beneficiaryId: HOP0, rate: '0.07', commissionAmount: '7' })])).rejects.toMatchObject({
        code: 'affiliate.accrual.conflict',
      });
      expect(await store.listByFeeEvent(FEE)).toHaveLength(1);
    });
  });
}

accrualConflictContract('MemoryAccrualStore', async () => new MemoryAccrualStore());

const URL_PG = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
const drizzleDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzleDir, f), 'utf8'));

if (!(await postgresAvailable(URL_PG))) {
  describe.skip('SqlAccrualStore conflict contract (Postgres unavailable)', () => {
    it('skipped', () => undefined);
  });
} else {
  const db = await createTestDb({
    service: 'identity',
    url: URL_PG,
    migrations: migrations.map((body) => (schema: string) => rewriteSchemaSql(body, 'identity', schema)),
  });
  afterAll(async () => {
    await db.drop();
  });
  accrualConflictContract(
    'SqlAccrualStore',
    async () => new SqlAccrualStore(db.sql),
    async () => {
      await db.truncateAll();
    },
  );
}

describe('issue #4545: the accrue door refuses conflicting durable terms', () => {
  it('producer accrue returns 409 affiliate.accrual.conflict on a corrected feeAmount for an existing feeEventId', async () => {
    const store = new MemoryAccrualStore();
    const f = Fastify({ logger: false });
    registerAffiliateProducerAccrue(f, {
      internalSecret: SECRET,
      referral: { loadParentMap: async () => new Map([[PAYER, HOP0]]) },
      freeze: { frozenIds: async () => new Set<string>() },
      accruals: store,
      accrualTierLaw: PUBLISHED,
      programmeDepth: 5,
    });
    await f.ready();
    try {
      const first = await f.inject(
        signedProducerPost(AFFILIATE_PRODUCER_PATH, {
          feeEventId: FEE,
          userId: PAYER,
          feeAmount: '100',
          asset: ASSET,
          sourceModule: 'trade',
        }),
      );
      expect(first.statusCode).toBe(200);

      const conflicting = await f.inject(
        signedProducerPost(AFFILIATE_PRODUCER_PATH, {
          feeEventId: FEE,
          userId: PAYER,
          feeAmount: '200',
          asset: ASSET,
          sourceModule: 'trade',
        }),
      );
      expect(conflicting.statusCode).toBe(409);
      expect(conflicting.json()).toMatchObject({ code: 'affiliate.accrual.conflict' });

      const stored = await store.listByFeeEvent(FEE);
      expect(stored).toHaveLength(1);
      expect(stored[0]!.commissionAmount).toBe('13');
    } finally {
      await f.close();
    }
  });
});
