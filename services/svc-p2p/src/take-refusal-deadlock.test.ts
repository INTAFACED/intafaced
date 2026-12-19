import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { describe, expect, it, beforeAll, beforeEach, afterAll } from 'vitest';
import { MemoryEventBus } from '@intafaced/events';
import { MemoryLedger, parseAmount as amt, recipes } from '@intafaced/ledger-client';
import { P2pService } from './p2p-service.js';
import { InstrumentService } from './instrument-service.js';
import { ANY_COUNTRY, TAKE_REFUSED_MESSAGE } from './instruments.js';
import { p2pLedgerOver } from './ledger-client.js';

const here = dirname(fileURLToPath(import.meta.url));
const migrations = [
  '0000_p2p_init.sql',
  '0001_p2p_payment_instruments.sql',
  '0002_p2p_instrument_field_guard.sql',
  '0003_p2p_dispute_ruling_invariant.sql',
  '0005_p2p_late_settle_error.sql',
  '0006_p2p_dispute_open_origin.sql',
  '0007_p2p_dispute_chat_thread.sql',
  '0010_p2p_immutable_trade_terms.sql',
  '0011_p2p_payto_snapshot.sql',
  '0012_p2p_dispute_resolution_match.sql',
  '0013_p2p_dispute_ruling_frozen.sql',
  '0014_p2p_escrow_lock_attempts.sql',
  '0015_p2p_customer_depth.sql',
  '0016_p2p_ops_escalation.sql',
  '0019_p2p_maker_verification_tier.sql',
  '0022_p2p_method_delist_reason.sql',
  '0023_p2p_take_step_ups.sql',
  '20261024075545_p2p_non_instant_methods.sql',
  '20261024111016_p2p_release_step_ups.sql',
  '20261024125300_p2p_trade_reminders.sql',
  '20261024133500_p2p_trade_mismatches.sql',
  '20261024141500_p2p_rail_exceptions.sql',
  '20261025003000_p2p_method_removal_pauses.sql',
  '20261025020000_p2p_method_rules.sql',
  '20261030125739_p2p_ad_lifecycle.sql',
  '20261030135324_p2p_private_ads.sql',
  '20261030194000_p2p_presence_console.sql',
  '20261106120000_p2p_ad_release_window.sql',
  '20261118060000_p2p_contract_escrow.sql',
  '20261130150000_p2p_ad_taker_requirements.sql',
  '20261218040000_p2p_contract_payment_window.sql',
  '20261218090000_p2p_contract_support_judge.sql',
].map((file) => readFileSync(join(here, '..', 'drizzle', file), 'utf8'));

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
  let ledger: MemoryLedger;
  let p2p: P2pService;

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
    await ledger.post(
      recipes.deposit({ userId: SELLER, assetId: ASSET, amount: amt('100000'), rail: 'test', railRef: crypto.randomUUID() }),
    );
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
    ledger = new MemoryLedger();
    p2p = new P2pService(sql, p2pLedgerOver(ledger), new MemoryEventBus('svc-p2p'), { instruments, feeBps: 0 });
    await registerMethod();
  });

  afterAll(async () => {
    await observer?.end({ timeout: 0 }).catch(() => undefined);
    await sql?.end({ timeout: 0 }).catch(() => undefined);
    await db?.drop();
    await adminStop();
  }, 30_000);

  describe('N concurrent refused takes on a pool of N', () => {
    it('all settle, and the service still serves an unrelated request', async () => {
      await sellerInstrument();
      const made = await offers(POOL_MAX);
      await warmPool();

      const takes = made.map((offer) =>
        p2p.takeOffer({ offerId: offer.id, takerId: BUYER, amount: amt('100'), method: 'zzz', tradeId: crypto.randomUUID() }).then(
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
            p2p
              .takeOffer({ offerId: o.id, takerId: BUYER, amount: amt('100'), method: 'zzz', tradeId: crypto.randomUUID() })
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
        p2p
          .takeOffer({ offerId: made[0]!.id, takerId: BUYER, amount: amt('100'), method: METHOD, tradeId: crypto.randomUUID() })
          .then((t) => t.status),
        10_000,
        'HUNG',
      );
      expect(trade).toBe('escrowed');
    }, 60_000);
  });

  describe('the denial is still written down', () => {
    it('logs one row per refusal, after the transaction that aborted', async () => {
      await sellerInstrument();
      const [offer] = await offers(1);

      await expect(
        p2p.takeOffer({ offerId: offer!.id, takerId: BUYER, amount: amt('100'), method: 'zzz', tradeId: crypto.randomUUID() }),
      ).rejects.toMatchObject({
        code: 'p2p.take_refused',
      });

      const log = await instruments.accessLogFor(SELLER, 100);
      expect(log).toHaveLength(1);
      expect(log[0]).toMatchObject({
        ownerId: SELLER,
        viewerId: BUYER,
        outcome: 'denied',
        denyReason: 'take_refused',
        instrumentId: null,
        tradeId: null,
      });

      expect(await sql`SELECT id FROM p2p.p2p_trades`).toHaveLength(0);
      expect((await p2p.getOffer(offer!.id)).remainingAmt).toBe(amt('500'));
      expect(ledger.totalsByAsset()[ASSET] ?? '0').toBe('0');
    }, 30_000);

    it('loses none of them under the concurrency that used to wedge it', async () => {
      await sellerInstrument();
      const made = await offers(POOL_MAX);
      await warmPool();

      await within(
        Promise.all(
          made.map((o) =>
            p2p
              .takeOffer({ offerId: o.id, takerId: BUYER, amount: amt('100'), method: 'zzz', tradeId: crypto.randomUUID() })
              .catch(() => null),
          ),
        ),
        WEDGED_AFTER_MS,
        [],
      );

      const log = await within(instruments.accessLogFor(SELLER, 100), 10_000, []);
      expect(log.filter((e) => e.outcome === 'denied' && e.denyReason === 'take_refused')).toHaveLength(POOL_MAX);
    }, 60_000);
  });

  describe('the refusals are still indistinguishable', () => {
    it('same error and same log row, whichever reason applied', async () => {
      await registerMethod('other-rail');

      await sellerInstrument('other-rail');
      const [listed] = await offers(1, ['other-rail']);
      for (const h of await instruments.listInstruments(SELLER, false, 200)) {
        if (h.status === 'active') await instruments.removeInstrument({ instrumentId: h.id, ownerId: SELLER });
      }
      const a = await p2p
        .takeOffer({ offerId: listed!.id, takerId: BUYER, amount: amt('100'), method: 'other-rail', tradeId: crypto.randomUUID() })
        .then(
          () => null,
          (e: Error & { code?: string }) => ({ name: e.name, code: e.code, message: e.message }),
        );

      await sellerInstrument(METHOD);
      await sellerInstrument('other-rail');
      const [notListed] = await offers(1, ['other-rail']);
      const b = await p2p
        .takeOffer({ offerId: notListed!.id, takerId: BUYER, amount: amt('100'), method: METHOD, tradeId: crypto.randomUUID() })
        .then(
          () => null,
          (e: Error & { code?: string }) => ({ name: e.name, code: e.code, message: e.message }),
        );

      expect(a).toEqual(b);
      expect(a).toEqual({ name: 'InstrumentError', code: 'p2p.take_refused', message: TAKE_REFUSED_MESSAGE });
      expect(a!.message).not.toContain('other-rail');
      expect(a!.message).not.toContain(METHOD);
      expect(a!.message).not.toContain('USD');
      expect(a!.message).not.toContain(SELLER);

      const log = await instruments.accessLogFor(SELLER, 100);
      expect(log).toHaveLength(2);
      const shape = (e: (typeof log)[number]) => ({
        outcome: e.outcome,
        denyReason: e.denyReason,
        viewerRole: e.viewerRole,
        viewerId: e.viewerId,
        instrumentId: e.instrumentId,
        tradeId: e.tradeId,
      });
      expect(shape(log[0]!)).toEqual(shape(log[1]!));
    }, 30_000);
  });
});
