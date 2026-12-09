import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryLedger, merchantClearing, parseAmount, railBoundary } from '@intafaced/ledger-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql } from 'postgres';
import type { MerchantCaller } from '../merchant-ops/roles.js';
import { PayService } from '../payment-service.js';
import { CardSandboxAdapter } from '../rails/card-sandbox.js';
import { RailRegistry } from '../rails/registry.js';
import { PostgresDisputeCaseStore } from './dispute-case-store.js';
import { payLedgerOver } from '../ledger-client.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzleDir, f), 'utf8'));

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) return { url: envUrl, stop: async () => undefined };
  const container = await testPostgres('postgres:16-alpine')
    .withDatabase('intafaced_dispute_case_test')
    .withUsername('intafaced')
    .withPassword('intafaced')
    .start();
  return { url: container.getConnectionUri(), stop: async () => void (await container.stop()) };
}

const nid = () => randomUUID();
const SECRET = 'svc-pay-test-secret-at-least-32-characters';

describe('Postgres dispute cases survive a new store', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql!: Sql;
  let merchant = '';
  const owner = nid();
  const caller = (): MerchantCaller => ({
    merchantId: merchant,
    userId: owner,
    role: 'owner',
    viaApiKey: false,
    interactive: true,
  });

  beforeAll(async () => {
    const admin = await openAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'pay', url: admin.url, migrations });
    sql = db.sql;
    merchant = (await sql<Array<{ id: string }>>`INSERT INTO pay.merchants (user_id) VALUES (${owner}) RETURNING id`)[0]!.id;
    await sql`UPDATE pay.merchants SET status = 'active'::pay.merchant_status WHERE id = ${merchant}`;
  }, 120_000);

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  });

  async function captured(railRef: string) {
    const rows = await sql<Array<{ id: string }>>`
      INSERT INTO pay.payments (merchant_id, amount, currency, method, rail_adapter, rail_ref, status)
      VALUES (${merchant}, '10', 'USDT', 'card', 'card-sandbox', ${railRef}, 'captured'::pay.payment_status)
      RETURNING id`;
    return rows[0]!.id;
  }

  function rail() {
    return new CardSandboxAdapter({ secret: SECRET, toleranceSeconds: 300 });
  }

  function payFor(store: PostgresDisputeCaseStore, adapter = rail(), ledger = new MemoryLedger()) {
    return new PayService(sql, payLedgerOver(ledger), new RailRegistry([adapter]), { disputeCases: store });
  }

  /** The row is inserted captured. Production capture would have credited clearing; these cases do too. */
  async function seedClearing(ledger: MemoryLedger, amount = '10') {
    await ledger.post({
      idempotencyKey: `test.clearing:${nid()}`,
      module: 'pay',
      reason: 'test.capture.seed',
      entries: [
        { account: railBoundary('card-sandbox', 'USDT'), direction: 'credit', amount: parseAmount(amount) },
        { account: merchantClearing(merchant, 'USDT'), direction: 'debit', amount: parseAmount(amount) },
      ],
    });
  }

  it('opens the ledger case when the rail due date is not a date', async () => {
    const noted: string[] = [];
    const adapter = new CardSandboxAdapter({
      secret: SECRET,
      toleranceSeconds: 300,
      noteMalformedEvidenceDueBy: (eventId) => noted.push(eventId),
    });
    const railRef = `ch_${nid()}`;
    await captured(railRef);
    const disputeId = `dp-bad-due-${nid()}`;
    const eventId = `evt-bad-${nid()}`;
    const ledger = new MemoryLedger();
    await seedClearing(ledger);
    const pay = payFor(new PostgresDisputeCaseStore(sql), adapter, ledger);
    const outcome = await pay.handleWebhook(
      'card-sandbox',
      adapter.signWebhook({
        id: eventId,
        type: 'dispute.opened',
        ref: railRef,
        amount: '10',
        assetId: 'USDT',
        disputeId,
        evidenceDueBy: 'not-a-date',
      }),
    );
    expect(outcome.applied).toBe(true);
    expect(noted).toEqual([eventId]);
    const opened = await new PostgresDisputeCaseStore(sql).get(disputeId);
    expect(opened?.status).toBe('open');
    expect(opened?.ledgerWire).toBe('posted');
    expect(opened?.ledgerTxId).toBeTruthy();
    const due = await sql<Array<{ response_due_at: Date | null }>>`
      SELECT response_due_at FROM pay.dispute_response_deadlines
       WHERE merchant_id = ${merchant} AND dispute_id = ${disputeId}`;
    expect(due[0]!.response_due_at).toBeNull();
  });
});
