import { payLedgerOver } from '../../ledger-client.js';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryLedger, formatAmount, parseAmount as amt, userAvailable } from '@intafaced/ledger-client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CardSandboxAdapter } from '../../rails/card-sandbox.js';
import { RailRegistry } from '../../rails/registry.js';
import { UserMoneyService } from '../../user-money-service.js';
import { PurchaseHoldService } from './service.js';

/** Purchase holds against a real Postgres and the reference ledger. TEST figures only. */
const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', '..', '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzleDir, f), 'utf8'));

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) return { url: envUrl, stop: async () => undefined };
  const container = await testPostgres('postgres:16-alpine')
    .withDatabase('intafaced_purchase_holds_test')
    .withUsername('intafaced')
    .withPassword('intafaced')
    .start();
  return { url: container.getConnectionUri(), stop: async () => void (await container.stop()) };
}

const SECRET = 'svc-pay-purchase-holds-secret-at-least-32-chars';
const USER = '11111111-1111-4111-8111-111111111111';
const OPERATOR = '99999999-9999-4999-8999-999999999999';
const DESTINATION = { kind: 'bank', ref: 'DE89370400440532013000' };
const T0 = new Date('2026-10-20T10:00:00.000Z');

describe('purchase holds (real Postgres)', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db!: TestDatabase;
  let ledger: MemoryLedger;
  let money: UserMoneyService;
  let holds: PurchaseHoldService;
  let clock = T0;

  beforeAll(async () => {
    const admin = await openAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'pay', url: admin.url, migrations });
  }, 120_000);

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);

  beforeEach(async () => {
    // Append-only tables refuse DELETE; TRUNCATE is the test reset.
    await db.sql`TRUNCATE pay.withdrawals, pay.deposits, pay.purchase_holds, pay.purchase_hold_releases, pay.purchase_hold_policy_events RESTART IDENTITY CASCADE`;
    clock = T0;
    ledger = new MemoryLedger();
    holds = new PurchaseHoldService({ sql: db.sql, now: () => clock });
    const rails = new RailRegistry([new CardSandboxAdapter({ secret: SECRET, toleranceSeconds: 300 })]);
    money = new UserMoneyService(db.sql, payLedgerOver(ledger), rails, {
      operatorCreditRails: ['card-sandbox'],
      purchaseHolds: holds.guard(),
    });
    await money.credit({
      userId: USER,
      assetId: 'USDT',
      amount: amt('100'),
      rail: 'card-sandbox',
      railRef: 'psp_ref_1',
      creditedBy: OPERATOR,
    });
  });

  const availableOf = async () => formatAmount((await ledger.balance(userAvailable(USER, 'USDT'))).amount);
  const record = (holdRef: string, amount: string, purchasedAt = clock, userId = USER) =>
    holds.record('founder-1', { holdRef, userId, assetId: 'USDT', amount, rail: 'card', purchasedAt: purchasedAt.toISOString() });
  const withdraw = (amount: string, clientRef: string) =>
    money.withdraw({ userId: USER, assetId: 'USDT', amount: amt(amount), rail: 'card-sandbox', destination: DESTINATION, clientRef });
  const withdrawalRows = async () => (await db.sql`SELECT 1 FROM pay.withdrawals`).length;

  it('parallel withdrawals under different references cannot together take held funds', async () => {
    await record('card:pay-1', '60');
    await holds.setPolicy('founder-1', { holdSeconds: 3 * 3600 });
    // 100 in the ledger, 60 held: only 40 may leave, however many ask at once.
    const results = await Promise.allSettled([withdraw('40', 'p-1'), withdraw('40', 'p-2'), withdraw('40', 'p-3'), withdraw('40', 'p-4')]);
    const sent = results.filter((r) => r.status === 'fulfilled');
    const refused = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
    expect(sent).toHaveLength(1);
    expect(refused.map((r) => r.reason.code)).toEqual([
      'pay.withdrawal_amount_held',
      'pay.withdrawal_amount_held',
      'pay.withdrawal_amount_held',
    ]);
    expect(await withdrawalRows()).toBe(1);
    expect(await availableOf()).toBe('60');
  });
});
