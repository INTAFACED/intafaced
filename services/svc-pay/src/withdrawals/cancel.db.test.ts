import { payLedgerOver } from '../ledger-client.js';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import {
  MemoryLedger,
  formatAmount,
  parseAmount as amt,
  userAvailable,
  withdrawalHoldAccount,
  type MemoryLedgerBook,
} from '@intafaced/ledger-client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CardSandboxAdapter } from '../rails/card-sandbox.js';
import { RailRegistry } from '../rails/registry.js';
import { UserMoneyService } from '../user-money-service.js';
import { WITHDRAWAL_CANCELED_CODE } from './status.js';

/** Cancelling a withdrawal against a real Postgres and the reference ledger. TEST figures only. */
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
    .withDatabase('intafaced_withdrawal_cancel_test')
    .withUsername('intafaced')
    .withPassword('intafaced')
    .start();
  return { url: container.getConnectionUri(), stop: async () => void (await container.stop()) };
}

const SECRET = 'svc-pay-withdrawal-cancel-secret-at-least-32';
const USER = '11111111-1111-4111-8111-111111111111';
const OPERATOR = '99999999-9999-4999-8999-999999999999';
const DESTINATION = { kind: 'bank', ref: 'DE89370400440532013000' };

describe('cancel a withdrawal (real Postgres)', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db!: TestDatabase;
  let ledger: MemoryLedger;
  let money: UserMoneyService;
  let card: CardSandboxAdapter;
  let rails: RailRegistry;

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
    await db.sql`TRUNCATE pay.withdrawals, pay.deposits RESTART IDENTITY CASCADE`;
    ledger = new MemoryLedger();
    card = new CardSandboxAdapter({ secret: SECRET, toleranceSeconds: 300 });
    rails = new RailRegistry([card]);
    money = new UserMoneyService(db.sql, payLedgerOver(ledger), rails, { operatorCreditRails: ['card-sandbox'] });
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
  const holdOf = async (id: string, attempt: number) =>
    formatAmount((await ledger.balance(withdrawalHoldAccount(USER, 'USDT', `${id}:${attempt}`))).amount);

  async function row(
    status: string,
    o: { clientRef?: string; userId?: string; attempts?: number; railRef?: string } = {},
  ): Promise<string> {
    const [r] = await db.sql<Array<{ id: string }>>`
      INSERT INTO pay.withdrawals (user_id, asset_id, amount, rail, destination, client_ref, rail_ref, status, attempts)
      VALUES (${o.userId ?? USER}, 'USDT', 40, 'card-sandbox', ${db.sql.json(DESTINATION)}, ${o.clientRef ?? 'w-1'},
              ${status === 'sent' ? (o.railRef ?? 'rail-1') : null}, ${status}::pay.withdrawal_status, ${o.attempts ?? 0})
      RETURNING id`;
    return r!.id;
  }

  it('a cancel while a lost hold post may still land is refused; once the bound has passed the late hold goes back', async () => {
    // The hold post's reply is lost: the post is still queued at the ledger and has not committed yet.
    let queued: Parameters<MemoryLedger['post']>[0] | null = null;
    const losing = new Proxy(ledger, {
      get(target, prop) {
        if (prop === 'post') {
          return async (req: Parameters<MemoryLedger['post']>[0]) => {
            if (req.idempotencyKey.startsWith('withdraw.hold:')) {
              queued = req;
              throw new Error('socket hang up');
            }
            return target.post(req);
          };
        }
        const value = Reflect.get(target, prop) as unknown;
        return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
      },
    }) as MemoryLedgerBook;
    const lost = new UserMoneyService(db.sql, payLedgerOver(losing), rails, { operatorCreditRails: ['card-sandbox'] });
    await expect(
      lost.withdraw({
        userId: USER,
        assetId: 'USDT',
        amount: amt('40'),
        rail: 'card-sandbox',
        destination: DESTINATION,
        clientRef: 'w-late',
      }),
    ).rejects.toMatchObject({ code: 'pay.ledger_outcome_unknown' });
    const [made] = await db.sql<Array<{ id: string }>>`SELECT id FROM pay.withdrawals WHERE client_ref = 'w-late'`;
    const id = made!.id;

    // The customer cancels inside the in-flight bound: refused, and the row stays pending with no cancel written.
    await expect(money.cancelWithdrawal({ userId: USER, withdrawalId: id })).rejects.toMatchObject({ code: 'pay.ledger_outcome_unknown' });
    const [mid] = await db.sql<Array<{ status: string; failure_code: string | null }>>`
      SELECT status::text, failure_code FROM pay.withdrawals WHERE id = ${id}`;
    expect(mid).toEqual({ status: 'pending', failure_code: null });

    // The queued hold commits late.
    await ledger.post(queued!);
    expect(await holdOf(id, 0)).toBe('40');
    expect(await availableOf()).toBe('60');

    // Past the bound the cancel decides from the key: it finds the late hold and gives it back, once.
    await db.sql`UPDATE pay.withdrawals SET hold_attempted_at = now() - interval '8 minutes' WHERE id = ${id}`;
    const done = await money.cancelWithdrawal({ userId: USER, withdrawalId: id });
    expect(done).toMatchObject({ status: 'failed', failureCode: WITHDRAWAL_CANCELED_CODE, holdReleased: true });
    expect(await holdOf(id, 0)).toBe('0');
    expect(await availableOf()).toBe('100');
  });

  it('a pending withdrawal whose lost hold never landed is cancelled once the bound has passed, and nothing moves', async () => {
    const id = await row('pending');
    await db.sql`UPDATE pay.withdrawals SET hold_attempted_at = now() - interval '8 minutes' WHERE id = ${id}`;
    const out = await money.cancelWithdrawal({ userId: USER, withdrawalId: id });
    expect(out).toMatchObject({ status: 'failed', failureCode: WITHDRAWAL_CANCELED_CODE, holdReleased: false });
    expect(await availableOf()).toBe('100');
  });

  // ── W-withdraw-07: a held withdrawal, judged by its dispatch journal ──

  /** A held row as `withdraw` leaves it: marked journalled, its hold booked, and optionally a journal row for its attempt. */
});
