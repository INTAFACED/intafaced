import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { describe, expect, it, beforeAll, beforeEach, afterAll } from 'vitest';
import { MemoryEventBus } from '@intafaced/events';
import { parseAmount as amt } from '@intafaced/ledger-client';
import { P2pService } from './p2p-service.js';
import { testDeals } from './testing/contract-deals.js';
import { InstrumentService } from './instrument-service.js';
import { ANY_COUNTRY } from './instruments.js';

const here = dirname(fileURLToPath(import.meta.url));
const migrations = readdirSync(join(here, '..', 'drizzle'))
  .filter((file) => file.endsWith('.sql'))
  .sort()
  .map((file) => readFileSync(join(here, '..', 'drizzle', file), 'utf8'));

const SELLER = '11111111-1111-4111-8111-111111111111';
const BUYER = '22222222-2222-4222-8222-222222222222';
const ASSET = 'USDT';
const METHOD = 'test-transfer';

const POOL_MAX = 10;

const WEDGED_AFTER_MS = 15_000;

function within<T>(promise: Promise<T>, ms: number, value: T): Promise<T> {
  const expiry = new Promise<T>((resolve) => {
    const timer = setTimeout(() => resolve(value), ms) as { unref?: () => void };
    timer.unref?.();
  });
  return Promise.race([promise, expiry]).catch(() => value);
}

const H8A_IMAGE = 'postgres:16-alpine';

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
      `H8a: svc-p2p take-refusal-deadlock is PG-hard (no skip-green). ` +
        `TEST_DATABASE_URL unset and Testcontainers could not start ${H8A_IMAGE}: ${msg}`,
    );
  }
}

describe('svc-p2p take-refusal-deadlock PG-hard (source)', () => {
  it('H8a money suite is not skip-green (no postgresAvailable / describe.skip)', () => {
    const src = readFileSync(fileURLToPath(import.meta.url), 'utf8');
    expect(src).not.toMatch(/\bpostgresAvailable\s*\(/);
    expect(src).not.toMatch(/describe\.skip\s*\(/);
    expect(src).not.toMatch(/\bit\.skip\s*\(/);
  });
});

describe('svc-p2p take refusal under concurrency', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql!: ReturnType<typeof postgres>;
  let observer!: ReturnType<typeof postgres>;
  let instruments!: InstrumentService;
  let p2p: P2pService;
  const deals = testDeals(() => p2p);

  beforeAll(async () => {
    const admin = await openH8aAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'p2p', url: admin.url, migrations });
    sql = postgres(db.url, {
      max: POOL_MAX,
      connection: { search_path: 'p2p,public', application_name: 'p2p-deadlock-test', statement_timeout: 15_000 },
      onnotice: () => undefined,
    });
    observer = postgres(db.url, { max: 1, onnotice: () => undefined });
    instruments = new InstrumentService(sql);
  }, 120_000);

  async function registerMethod(methodId = METHOD) {
    await instruments.registerMethodSchema({
      methodId,
      country: ANY_COUNTRY,
      label: 'Test transfer',
      fields: [{ key: 'account_reference', label: 'Account reference', required: true }],
    });
  }

  async function sellerInstrument(methodId = METHOD) {
    await instruments.createInstrument({
      ownerId: SELLER,
      methodId,
      country: 'DE',
      fiatCurrency: 'USD',
      label: 'Main account',
      details: { account_reference: 'ref-0001' },
      instrumentId: crypto.randomUUID(),
    });
  }

  async function offers(count: number, methods: string[] = [METHOD]) {
    const made = [];
    for (let i = 0; i < count; i++) {
      made.push(
        await p2p.createOffer({
          makerId: SELLER,
          side: 'sell',
          asset: ASSET,
          fiatCurrency: 'USD',
          priceType: 'fixed',
          price: amt('1'),
          minAmt: amt('10'),
          maxAmt: amt('500'),
          totalAmt: amt('500'),
          methods,
        }),
      );
    }
    return made;
  }

  async function warmPool() {
    await Promise.all(Array.from({ length: POOL_MAX }, () => sql`SELECT pg_sleep(0.05)`));
  }

  async function idleInTransaction(): Promise<number> {
    const rows = await observer<Array<{ n: number }>>`
      SELECT count(*)::int AS n FROM pg_stat_activity
       WHERE application_name = 'p2p-deadlock-test' AND state = 'idle in transaction'
    `;
    return rows[0]?.n ?? 0;
  }

  beforeEach(async () => {
    await db!.truncateAll();
    p2p = new P2pService(sql, new MemoryEventBus('svc-p2p'), { instruments, feeBps: 0 });
    await registerMethod();
  });

  afterAll(async () => {
    await observer?.end({ timeout: 0 }).catch(() => undefined);
    await sql?.end({ timeout: 0 }).catch(() => undefined);
    await db?.drop();
    await adminStop();
  }, 30_000);

  describe('an ad edit on a pool of one', () => {
    it('changes the maximum while the merchant standing is read from the same pool', async () => {
      await sellerInstrument();
      const [ad] = await offers(1);
      const one = postgres(db!.url, { max: 1, connection: { search_path: 'p2p,public' }, onnotice: () => undefined });
      try {
        const service = new P2pService(one, new MemoryEventBus('svc-p2p'), {
          instruments: new InstrumentService(one),
          feeBps: 0,
          merchantStatusOf: async (userId) => {
            await one`SELECT status FROM p2p.p2p_merchants WHERE user_id = ${userId}`;
            return null;
          },
        });
        const edit = service
          .updateOffer({ offerId: ad!.id, makerId: SELLER, idempotencyKey: 'raise-max', maxAmt: amt('400') })
          .then((offer) => offer.maxAmt);
        expect(await within<bigint | string>(edit, WEDGED_AFTER_MS, 'WEDGED')).toBe(amt('400'));
      } finally {
        await one.end({ timeout: 0 });
      }
    }, 60_000);
  });

  describe('N concurrent refused takes on a pool of N', () => {
    it('all settle, and the service still serves an unrelated request', async () => {
      await sellerInstrument();
      const made = await offers(POOL_MAX);
      await warmPool();

      const takes = made.map((offer) =>
        deals.take({ offerId: offer.id, takerId: BUYER, amount: amt('100'), method: 'zzz', tradeId: crypto.randomUUID() }).then(
          () => 'resolved',
          (err: unknown) => `rejected:${(err as { code?: string }).code}`,
        ),
      );

      const settled = await within(Promise.all(takes), WEDGED_AFTER_MS, ['WEDGED']);

      expect(settled).toEqual(Array.from({ length: POOL_MAX }, () => 'rejected:p2p.take_refused'));

      expect(await idleInTransaction()).toBe(0);

      const healthy = await within(
        p2p.getOffer(made[0]!.id).then(() => 'served'),
        10_000,
        'HUNG',
      );
      expect(healthy).toBe('served');
    }, 60_000);

    it('leaves the attacked offers takeable — the row locks are released', async () => {
      await sellerInstrument();
      const made = await offers(POOL_MAX);
      await warmPool();

      await within(
        Promise.all(
          made.map((o) =>
            deals
              .take({ offerId: o.id, takerId: BUYER, amount: amt('100'), method: 'zzz', tradeId: crypto.randomUUID() })
              .catch(() => null),
          ),
        ),
        WEDGED_AFTER_MS,
        [],
      );

      const rows = await within(
        observer<Array<{ n: number }>>`
          SELECT count(*)::int AS n FROM pg_locks
           WHERE relation = 'p2p.offers'::regclass AND mode = 'RowShareLock' AND granted
        `.then((r) => r[0]?.n ?? -1),
        10_000,
        -1,
      );
      expect(rows).toBe(0);

      const trade = await within(
        deals
          .take({ offerId: made[0]!.id, takerId: BUYER, amount: amt('100'), method: METHOD, tradeId: crypto.randomUUID() })
          .then((t) => t.status),
        10_000,
        'HUNG',
      );
      expect(trade).toBe('escrowed');
    }, 60_000);
  });
});
