/**
 * Subscription creation & execution original identity binding.
 *
 * Proves against real Postgres:
 * - Populated upgrade preserves legacy NULL idempotency_key and NULL last_attempt_at without fabrication.
 * - Unsupported reuse/retry of legacy NULL-proof rows is refused by service and DB triggers.
 * - New executions bind original durable business keys and real attempt times (attempted_at = last_attempt_at = now).
 * - Concurrent creation converges cleanly; replay with changed parties or amounts refuses pay.idempotency_conflict.
 * - Interrupted execution (`status = 'pending'`) reconciles an already-opened invoice without double-invoicing
 *   and never exceeds MAX_ATTEMPTS_PER_CYCLE.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MemoryLedger, parseAmount as amt } from '@intafaced/ledger-client';
import { PayService } from './payment-service.js';
import { payLedgerOver } from './ledger-client.js';
import { RailRegistry } from './rails/registry.js';
import { CardSandboxAdapter } from './rails/card-sandbox.js';
import { SubscriptionService, type SubscriptionInvoiceOpener } from './subscriptions/subscription-service.js';
import { MAX_ATTEMPTS_PER_CYCLE, chargeIdempotencyKey } from './subscriptions/charge-cycle.js';
import { truncatePayForTest } from './payment-events-test-reset.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', 'drizzle');
const allUpFiles = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort();
const BINDING_MIGRATION = '20261203055153_pay_subscription_identity_binding.sql';
const filesBeforeBinding = allUpFiles.filter((f) => f < BINDING_MIGRATION);
const allMigrations = allUpFiles.map((f) => readFileSync(join(drizzle, f), 'utf8'));

const H8A_IMAGE = 'postgres:16-alpine';
const SECRET = 'svc-pay-subscription-identity-test-secret-32-chars';
const MERCHANT_USER = '11111111-1111-4111-8111-111111111111';
const STARTS = new Date('2026-01-01T00:00:00.000Z');

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) return { url: envUrl, stop: async () => undefined };
  const container = await testPostgres(H8A_IMAGE)
    .withDatabase('intafaced_sub_identity_test')
    .withUsername('intafaced')
    .withPassword('intafaced')
    .start();
  return {
    url: container.getConnectionUri(),
    stop: async () => {
      await container.stop();
    },
  };
}

async function runMigrate(url: string, down = false) {
  return new Promise<{ code: number | null; output: string }>((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', 'tsx', 'scripts/migrate.ts', ...(down ? ['--down'] : [])], {
      cwd: join(here, '..'),
      env: { ...process.env, DATABASE_URL: url },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout?.on('data', (chunk) => (output += chunk));
    child.stderr?.on('data', (chunk) => (output += chunk));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, output }));
  });
}

describe('populated subscription upgrade preserves legacy NULL proof without fabricating keys or timestamps', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;

  beforeAll(async () => {
    const admin = await openAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({
      service: 'pay',
      url: admin.url,
      migrations: filesBeforeBinding.map((f) => readFileSync(join(drizzle, f), 'utf8')),
    });
    await db.sql`CREATE TABLE pay.__migrations(name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`;
    for (const f of filesBeforeBinding) {
      await db.sql`INSERT INTO pay.__migrations(name) VALUES (${f})`;
    }
  }, 120_000);

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);

  it('keeps legacy NULL idempotency_key and last_attempt_at intact and refuses unsupported reuse', async () => {
    const sql = db!.sql;
    const [merchant] = await sql<Array<{ id: string }>>`
      INSERT INTO pay.merchants (user_id, mode, tier, kyb_status, status, pricing, settlement_prefs)
      VALUES (${MERCHANT_USER}, 'gateway', 0, 'none', 'active', '{"feeBps":250}'::jsonb, '{}'::jsonb)
      RETURNING id
    `;
    const subs = new SubscriptionService(sql, () => STARTS, undefined, { defaultFeeBps: 250 });
    const mandate = await subs.createMandate({
      merchantId: merchant!.id,
      customerId: 'cust-legacy-1',
      assetId: 'USDT',
      amount: amt('25'),
      cadence: 'monthly',
      startsAt: STARTS,
    });
    const sub = await subs.createSubscription({ mandateId: mandate.id });

    // Pre-upgrade legacy execution row with NULL idempotency_key and NULL last_attempt_at.
    const [legacyRejected] = await sql<Array<{ id: string }>>`
      INSERT INTO pay.subscription_executions (
        subscription_id, occurrence, amount, status, idempotency_key, attempt_count, last_attempt_at
      ) VALUES (
        ${sub.id}, 0, 25::numeric, 'rejected', NULL, 1, NULL
      )
      RETURNING id
    `;

    // Apply forward migration through the actual migration runner.
    const up = await runMigrate(db!.url);
    expect(up.code, up.output).toBe(0);

    // Legacy NULL proof must remain NULL — never fabricated!
    const [afterUpgrade] = await sql<Array<{ idempotency_key: string | null; last_attempt_at: Date | null }>>`
      SELECT idempotency_key, last_attempt_at FROM pay.subscription_executions WHERE id = ${legacyRejected!.id}
    `;
    expect(afterUpgrade).toEqual({ idempotency_key: null, last_attempt_at: null });

    // Attempting to retry/reuse the legacy NULL row refuses with typed error and leaves NULLs untouched.
    await expect(
      subs.attemptCycle({
        sub,
        mandate,
        frame: {
          cadence: mandate.cadence,
          mandateStartsAt: mandate.startsAt,
          mandateEndsAt: mandate.endsAt,
          anchorAt: sub.anchorAt,
          anchorOccurrence: sub.anchorOccurrence,
        },
        occurrence: 0,
        isRetry: true,
        now: new Date('2026-01-10T00:00:00.000Z'),
      }),
    ).rejects.toMatchObject({ code: 'pay.subscription_legacy_identity_unknown' });

    const [afterRefusedRetry] = await sql<Array<{ idempotency_key: string | null; last_attempt_at: Date | null; attempt_count: number }>>`
      SELECT idempotency_key, last_attempt_at, attempt_count
        FROM pay.subscription_executions WHERE id = ${legacyRejected!.id}
    `;
    expect(afterRefusedRetry).toEqual({ idempotency_key: null, last_attempt_at: null, attempt_count: 1 });

    // Direct SQL attempts to fabricate key or timestamp on the legacy row are blocked by DB trigger.
    const fabricatedKey = chargeIdempotencyKey({ subscriptionId: sub.id, occurrence: 0 });
    await expect(
      sql`UPDATE pay.subscription_executions SET idempotency_key = ${fabricatedKey} WHERE id = ${legacyRejected!.id}`,
    ).rejects.toMatchObject({ code: '23514' });
    await expect(
      sql`UPDATE pay.subscription_executions SET last_attempt_at = ${STARTS} WHERE id = ${legacyRejected!.id}`,
    ).rejects.toMatchObject({ code: '23514' });

    // New inserts missing original business key or real attempt time are blocked by DB trigger.
    await expect(
      sql`
        INSERT INTO pay.subscription_executions (subscription_id, occurrence, amount, status, idempotency_key, last_attempt_at)
        VALUES (${sub.id}, 1, 25::numeric, 'pending', NULL, ${STARTS})
      `,
    ).rejects.toMatchObject({ code: '23514' });
    await expect(
      sql`
        INSERT INTO pay.subscription_executions (subscription_id, occurrence, amount, status, idempotency_key, last_attempt_at)
        VALUES (${sub.id}, 1, 25::numeric, 'pending', ${chargeIdempotencyKey({ subscriptionId: sub.id, occurrence: 1 })}, NULL)
      `,
    ).rejects.toMatchObject({ code: '23514' });
  }, 60_000);
});

describe('subscription creation binding, real attempt times, and interrupted execution recovery', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql!: TestDatabase['sql'];
  let ledger: MemoryLedger;
  let pay: PayService;
  let openerCalls: number[];

  beforeAll(async () => {
    const admin = await openAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'pay', url: admin.url, migrations: allMigrations });
    sql = db.sql;
  }, 120_000);

  beforeEach(async () => {
    await truncatePayForTest(
      sql,
      'pay',
      `TRUNCATE pay.subscription_create_idempotency, pay.subscription_executions, pay.subscriptions,
                pay.subscription_mandates, pay.payment_events, pay.payments, pay.merchants
       RESTART IDENTITY CASCADE`,
    );
    ledger = new MemoryLedger();
    openerCalls = [];
    pay = new PayService(
      sql,
      payLedgerOver(ledger),
      new RailRegistry([new CardSandboxAdapter({ secret: SECRET, toleranceSeconds: 300 })]),
      { defaultFeeBps: 250 },
    );
  });

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);

  const opener: SubscriptionInvoiceOpener = async (input) => {
    openerCalls.push(input.occurrence);
    const payment = await pay.createPayment({
      merchantId: input.merchantId,
      amount: input.amount,
      assetId: input.assetId,
      method: 'card',
      railAdapter: 'card-sandbox',
      instrument: { kind: 'card', token: 'tok_ok' },
      metadata: {
        source: 'subscription',
        subscriptionId: input.subscriptionId,
        occurrence: String(input.occurrence),
        subscriptionCycleKey: input.idempotencyKey,
      },
    });
    return { paymentId: payment.id };
  };

  it('handles concurrent creation and refuses replay with changed parties or amounts', async () => {
    const m = await pay.createMerchant({ userId: MERCHANT_USER, pricing: { feeBps: 250 } });
    const subs = new SubscriptionService(sql, () => STARTS, opener, { defaultFeeBps: 250 });

    const mandateA = await subs.createMandate({
      merchantId: m.id,
      customerId: 'cust-party-a',
      assetId: 'USDT',
      amount: amt('20'),
      cadence: 'monthly',
      startsAt: STARTS,
    });
    const mandateDifferentCustomer = await subs.createMandate({
      merchantId: m.id,
      customerId: 'cust-party-b',
      assetId: 'USDT',
      amount: amt('20'),
      cadence: 'monthly',
      startsAt: STARTS,
    });
    const mandateDifferentAmount = await subs.createMandate({
      merchantId: m.id,
      customerId: 'cust-party-a',
      assetId: 'USDT',
      amount: amt('99'),
      cadence: 'monthly',
      startsAt: STARTS,
    });

    // Concurrent creation with the same key converges on one subscription.
    const [r1, r2] = await Promise.all([
      subs.createSubscription({ mandateId: mandateA.id, idempotencyKey: 'create-key-1' }),
      subs.createSubscription({ mandateId: mandateA.id, idempotencyKey: 'create-key-1' }),
    ]);
    expect(r1.id).toBe(r2.id);

    // Replay with changed party (different customer) refuses conflict.
    await expect(subs.createSubscription({ mandateId: mandateDifferentCustomer.id, idempotencyKey: 'create-key-1' })).rejects.toMatchObject(
      { code: 'pay.idempotency_conflict' },
    );

    // Replay with changed amount refuses conflict.
    await expect(subs.createSubscription({ mandateId: mandateDifferentAmount.id, idempotencyKey: 'create-key-1' })).rejects.toMatchObject({
      code: 'pay.idempotency_conflict',
    });

    // Even if the mandate row's amount is altered directly in DB, replay with original key refuses conflict.
    await sql`UPDATE pay.subscription_mandates SET amount = 35::numeric WHERE id = ${mandateA.id}`;
    await expect(subs.createSubscription({ mandateId: mandateA.id, idempotencyKey: 'create-key-1' })).rejects.toMatchObject({
      code: 'pay.idempotency_conflict',
    });

    // Bound creation key cannot be deleted or pointed to another subscription.
    await expect(sql`DELETE FROM pay.subscription_create_idempotency WHERE idempotency_key = 'create-key-1'`).rejects.toMatchObject({
      code: '23514',
    });
  });

  it('binds real attempt times and recovers interrupted pending execution without opening a duplicate invoice', async () => {
    const m = await pay.createMerchant({ userId: MERCHANT_USER, pricing: { feeBps: 250 } });
    const subs = new SubscriptionService(sql, () => STARTS, opener, { defaultFeeBps: 250 });
    const mandate = await subs.createMandate({
      merchantId: m.id,
      customerId: 'cust-interrupted',
      assetId: 'USDT',
      amount: amt('15'),
      cadence: 'monthly',
      startsAt: STARTS,
    });
    const sub = await subs.createSubscription({ mandateId: mandate.id, idempotencyKey: 'sub-interrupted-1' });
    const frame = {
      cadence: mandate.cadence,
      mandateStartsAt: mandate.startsAt,
      mandateEndsAt: mandate.endsAt,
      anchorAt: sub.anchorAt,
      anchorOccurrence: sub.anchorOccurrence,
    };

    const t0 = new Date('2026-01-01T00:00:00.000Z');
    const key0 = chargeIdempotencyKey({ subscriptionId: sub.id, occurrence: 0 });

    // Simulate an execution that claimed occurrence 0, opened its invoice, and crashed while still `pending`.
    await sql`
      INSERT INTO pay.subscription_executions (
        subscription_id, occurrence, amount, status, idempotency_key,
        attempt_count, attempted_at, last_attempt_at
      ) VALUES (
        ${sub.id}, 0, 15::numeric, 'pending', ${key0}, 1, ${t0}, ${t0}
      )
    `;
    const committedInvoice = await pay.createPayment({
      merchantId: m.id,
      amount: amt('15'),
      assetId: 'USDT',
      method: 'card',
      railAdapter: 'card-sandbox',
      instrument: { kind: 'card', token: 'tok_ok' },
      metadata: {
        source: 'subscription',
        subscriptionId: sub.id,
        occurrence: '0',
        subscriptionCycleKey: key0,
      },
    });

    // Recovery must link the already-opened invoice directly without calling opener again or burning attempt_count.
    const tResume = new Date('2026-01-02T00:00:00.000Z');
    const resumed = await subs.attemptCycle({ sub, mandate, frame, occurrence: 0, isRetry: true, now: tResume });
    expect(resumed).toMatchObject({ outcome: 'invoiced', idempotencyKey: key0 });
    expect(openerCalls).toEqual([]);

    const [row0] = await sql<
      Array<{
        status: string;
        payment_id: string | null;
        idempotency_key: string | null;
        attempt_count: number;
        attempted_at: Date;
        last_attempt_at: Date | null;
      }>
    >`
      SELECT status, payment_id, idempotency_key, attempt_count, attempted_at, last_attempt_at
        FROM pay.subscription_executions
       WHERE subscription_id = ${sub.id} AND occurrence = 0
    `;
    expect(row0).toMatchObject({
      status: 'invoiced',
      payment_id: committedInvoice.id,
      idempotency_key: key0,
      attempt_count: 1,
    });
    expect(row0!.attempted_at.toISOString()).toBe(t0.toISOString());
    expect(row0!.last_attempt_at!.toISOString()).toBe(t0.toISOString());

    // A fresh occurrence binds attempted_at AND last_attempt_at to the real passed attempt time `t1`.
    const t1 = new Date('2026-02-01T12:34:56.000Z');
    const res1 = await subs.attemptCycle({ sub, mandate, frame, occurrence: 1, isRetry: false, now: t1 });
    expect(res1.outcome).toBe('invoiced');
    const [row1] = await sql<Array<{ attempted_at: Date; last_attempt_at: Date | null; idempotency_key: string | null }>>`
      SELECT attempted_at, last_attempt_at, idempotency_key
        FROM pay.subscription_executions
       WHERE subscription_id = ${sub.id} AND occurrence = 1
    `;
    expect(row1!.attempted_at.toISOString()).toBe(t1.toISOString());
    expect(row1!.last_attempt_at!.toISOString()).toBe(t1.toISOString());
    expect(row1!.idempotency_key).toBe(chargeIdempotencyKey({ subscriptionId: sub.id, occurrence: 1 }));

    // An interrupted pending row already at MAX_ATTEMPTS_PER_CYCLE must never exceed MAX_ATTEMPTS_PER_CYCLE.
    const key2 = chargeIdempotencyKey({ subscriptionId: sub.id, occurrence: 2 });
    const t2 = new Date('2026-03-01T00:00:00.000Z');
    await sql`
      INSERT INTO pay.subscription_executions (
        subscription_id, occurrence, amount, status, idempotency_key,
        attempt_count, attempted_at, last_attempt_at
      ) VALUES (
        ${sub.id}, 2, 15::numeric, 'pending', ${key2}, ${MAX_ATTEMPTS_PER_CYCLE}, ${t2}, ${t2}
      )
    `;
    const res2 = await subs.attemptCycle({ sub, mandate, frame, occurrence: 2, isRetry: true, now: t2 });
    expect(res2).toEqual({ outcome: 'already-fired', idempotencyKey: key2 });
    const [row2] = await sql<Array<{ attempt_count: number }>>`
      SELECT attempt_count FROM pay.subscription_executions WHERE subscription_id = ${sub.id} AND occurrence = 2
    `;
    expect(row2!.attempt_count).toBe(MAX_ATTEMPTS_PER_CYCLE);
  });
});
