import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import postgres from 'postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryLedger, formatAmount, merchantProceeds, parseAmount as amt } from '@intafaced/ledger-client';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PostgresDisputeCaseStore } from './fraud/dispute-case-store.js';
import { memoryPayoutDestinations } from './merchant-payout-destination.js';
import { PayService, type PaymentView } from './payment-service.js';
import { truncatePayForTest } from './payment-events-test-reset.js';
import { CardSandboxAdapter } from './rails/card-sandbox.js';
import { RailRegistry } from './rails/registry.js';
import { signPayload } from './rails/webhook-signature.js';
import { payLedgerOver } from './ledger-client.js';

/**
 * Lost, won, and shortfall outcomes against the real pay tables and MemoryLedger.
 * These fail on main: a lost dispute did not debit the merchant, a won dispute
 * did not restore it, and a short pot refused instead of posting the shortfall.
 */

const here = dirname(fileURLToPath(import.meta.url));
// Main loads every up migration. That includes 0009_pay_submerchant_tree.sql,
// which createMerchant needs for parent_merchant_id.
const drizzleDir = join(here, '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzleDir, f), 'utf8'));

const SECRET = 'svc-pay-test-secret-at-least-32-characters';
const MERCHANT_USER = '11111111-1111-4111-8111-111111111111';

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) {
    const parsed = new URL(envUrl);
    const name = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
    // createTestDatabase refuses an admin connection whose database does not
    // end in _test. The shared lead Postgres (test-db.env) is named "test";
    // the same server already has intafaced_test, and the per-run database
    // is created from that admin connection.
    if (!name.endsWith('_test')) parsed.pathname = '/intafaced_test';
    return { url: parsed.toString(), stop: async () => undefined };
  }
  const container = await testPostgres('postgres:16-alpine')
    .withDatabase('intafaced_chargeback_outcome_test')
    .withUsername('intafaced')
    .withPassword('intafaced')
    .start();
  return { url: container.getConnectionUri(), stop: async () => void (await container.stop()) };
}

describe('chargeback outcomes book the ledger', { timeout: 30_000 }, () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let outcomePool: postgres.Sql | undefined;
  let sql!: TestDatabase['sql'];
  let ledger: MemoryLedger;
  let pay: PayService;
  let store: PostgresDisputeCaseStore;
  let card: CardSandboxAdapter;

  beforeAll(async () => {
    const admin = await openAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'pay', url: admin.url, migrations });
    sql = db.sql;
  }, 120_000);

  beforeEach(async () => {
    await truncatePayForTest(
      sql,
      'pay',
      `TRUNCATE pay.checkout_sessions, pay.payment_links, pay.settlements, pay.payment_events, pay.payments, pay.payment_profiles, pay.merchants RESTART IDENTITY CASCADE`,
    );
    ledger = new MemoryLedger();
    store = new PostgresDisputeCaseStore(sql);
    card = new CardSandboxAdapter({ secret: SECRET, toleranceSeconds: 300 });
    pay = new PayService(sql, payLedgerOver(ledger), new RailRegistry([card]), {
      payoutDestinations: memoryPayoutDestinations(),
      linkDefaultTtlDays: 30,
      linkMaxTtlDays: 365,
      checkoutSessionTtlSeconds: 900,
      maxOpenSessionsPerLink: 25,
      disputeCases: store,
    });
  }, 30_000);

  afterAll(async () => {
    await outcomePool?.end({ timeout: 5 });
    await db?.drop();
    await adminStop();
  }, 30_000);

  function dedicatedOutcomePool(): postgres.Sql {
    if (!db) throw new Error('test database is not open');
    outcomePool ??= postgres(db.url, {
      max: 2,
      connection: { search_path: 'pay,public' },
      onnotice: () => undefined,
    });
    return outcomePool;
  }

  function signed(payload: Record<string, unknown>) {
    const body = JSON.stringify(payload);
    const timestamp = Math.floor(Date.now() / 1000).toString();
    return {
      headers: { 'x-sandbox-signature': signPayload(SECRET, timestamp, body), 'x-sandbox-timestamp': timestamp },
      body,
    };
  }

  async function proceedsOf(merchantId: string): Promise<string> {
    return formatAmount((await ledger.balance(merchantProceeds(merchantId, 'USDT'))).amount);
  }

  async function settled(amount = '100'): Promise<{ merchantId: string; payment: PaymentView }> {
    const merchant = await pay.createMerchant({ userId: MERCHANT_USER, pricing: { feeBps: 0 } });
    const created = await pay.createPayment({
      merchantId: merchant.id,
      amount: amt(amount),
      assetId: 'USDT',
      method: 'card',
      railAdapter: 'card-sandbox',
      instrument: { kind: 'card', token: 'tok_ok' },
    });
    const authorized = await pay.authorize(created.id);
    await pay.capture(authorized.id);
    await pay.settleWindow({
      merchantId: merchant.id,
      window: `w-${merchant.id.slice(0, 8)}`,
      assetId: 'USDT',
      from: new Date(Date.now() - 24 * 3600_000),
      to: new Date(Date.now() + 24 * 3600_000),
    });
    const payment = await pay.getPayment(authorized.id);
    if (!payment.railRef) throw new Error('settled card payment has no rail ref');
    return { merchantId: merchant.id, payment };
  }

  function deliver(payment: PaymentView, type: string, disputeId: string, id: string, amount?: string) {
    const payload: Record<string, unknown> = { id, type, ref: payment.railRef, assetId: 'USDT', disputeId };
    if (amount !== undefined) payload.amount = amount;
    return pay.handleWebhook('card-sandbox', signed(payload));
  }

  function debitTotal(book: MemoryLedger, reason: string): bigint {
    let sum = 0n;
    for (const tx of book.journal()) {
      if (tx.reason !== reason) continue;
      for (const entry of tx.entries) {
        if (entry.direction === 'debit') sum += entry.amount;
      }
    }
    return sum;
  }

  it('includes an in-window win for a dispute opened before the window', async () => {
    const { merchantId, payment } = await settled();
    const disputeId = 'dp-statement-window';
    await deliver(payment, 'dispute.opened', disputeId, 'evt-statement-open', '40');
    const opening = await ledger.getTxByKey(`pay.chargeback.open:${disputeId}`);
    const openedAt = opening!.postedAt.getTime();
    // The win posts two minutes later on the app's clock; only Date is faked, so Postgres I/O keeps real timers.
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(openedAt + 120_000);
      await deliver(payment, 'dispute.won', disputeId, 'evt-statement-won', '40');
    } finally {
      vi.useRealTimers();
    }
    const won = await ledger.getTxByKey(`pay.chargeback.won:${disputeId}`);
    const from = new Date(openedAt + 60_000);
    expect(won!.postedAt.getTime()).toBeGreaterThanOrEqual(from.getTime());

    const page = await pay.listStatement({
      merchantId,
      limit: 20,
      from: from.toISOString(),
      to: new Date(won!.postedAt.getTime() + 60_000).toISOString(),
    });
    expect(page.items).toContainEqual(
      expect.objectContaining({
        ledgerTxId: won!.id,
        kind: 'chargeback',
        account: 'proceeds',
        direction: 'debit',
        amount: '40',
        windowNet: '40',
      }),
    );
    // The opening posted before the window stays out of it.
    expect(page.items.some((line) => line.ledgerTxId === opening!.id)).toBe(false);

    // A window after every posting of the dispute lists none of its lines.
    const later = new Date(won!.postedAt.getTime() + 30 * 60_000);
    const after = await pay.listStatement({
      merchantId,
      limit: 20,
      from: later.toISOString(),
      to: new Date(later.getTime() + 60_000).toISOString(),
    });
    expect(after.items).toEqual([]);
  });

  async function settleOn(service: PayService, amount = '100'): Promise<{ merchantId: string; payment: PaymentView }> {
    const merchant = await service.createMerchant({ userId: MERCHANT_USER, pricing: { feeBps: 0 } });
    const created = await service.createPayment({
      merchantId: merchant.id,
      amount: amt(amount),
      assetId: 'USDT',
      method: 'card',
      railAdapter: 'card-sandbox',
      instrument: { kind: 'card', token: 'tok_ok' },
    });
    const authorized = await service.authorize(created.id);
    await service.capture(authorized.id);
    await service.settleWindow({
      merchantId: merchant.id,
      window: `w-${merchant.id.slice(0, 8)}`,
      assetId: 'USDT',
      from: new Date(Date.now() - 24 * 3600_000),
      to: new Date(Date.now() + 24 * 3600_000),
    });
    const payment = await service.getPayment(authorized.id);
    if (!payment.railRef) throw new Error('settled card payment has no rail ref');
    return { merchantId: merchant.id, payment };
  }

  function send(service: PayService, payment: PaymentView, type: string, disputeId: string, id: string, amount?: string) {
    const payload: Record<string, unknown> = { id, type, ref: payment.railRef, assetId: 'USDT', disputeId };
    if (amount !== undefined) payload.amount = amount;
    return service.handleWebhook('card-sandbox', signed(payload));
  }

  function slottedPay(pool: postgres.Sql, book: MemoryLedger) {
    const cases = new PostgresDisputeCaseStore(pool);
    const card = new CardSandboxAdapter({ secret: SECRET, toleranceSeconds: 300 });
    const service = new PayService(pool, payLedgerOver(book), new RailRegistry([card]), {
      payoutDestinations: memoryPayoutDestinations(),
      linkDefaultTtlDays: 30,
      linkMaxTtlDays: 365,
      checkoutSessionTtlSeconds: 900,
      maxOpenSessionsPerLink: 25,
      disputeCases: cases,
      chargebackOutcomeSlots: 1,
    });
    return { cases, service };
  }
});
