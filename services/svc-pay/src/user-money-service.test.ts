import { payLedgerOver } from './ledger-client.js';
import postgres from 'postgres';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { describe, expect, it, beforeAll, beforeEach, afterAll } from 'vitest';
import {
  MemoryLedger,
  LedgerError,
  formatAmount,
  parseAmount as amt,
  railBoundary,
  recipes,
  userAvailable,
  withdrawalHoldAccount,
} from '@intafaced/ledger-client';
import { PayError } from './payment-service.js';
import { UserMoneyService } from './user-money-service.js';
import { RailRegistry } from './rails/registry.js';
import { CardSandboxAdapter } from './rails/card-sandbox.js';
import { CryptoNativeAdapter } from './rails/crypto-native.js';
import { MemoryChain } from './rails/chain-port.js';

/**
 * A PER-RUN DATABASE, created and dropped by this suite.
 *
 * This suite APPLIES MIGRATIONS and TRUNCATES TABLES. Pointed at the shared
 * `intafaced` database it did both to the schema and the rows every other
 * worktree and the running docker stack were using — which is how a branch
 * broke `main`'s tests from a different checkout, with live rows in
 * `pay.deposits` / `pay.withdrawals`. #211 moved it to `intafaced_test`, which
 * fixed that and left a smaller version of it: `intafaced_test` is shared too,
 * so two worktrees running THIS FILE still truncated each other.
 *
 * pay's SQL is schema-qualified (`pay.…`) on purpose — §2 keeps a service
 * physically unable to reach outside its own schema. That is exactly why
 * `createTestDb`'s generated schema (`test_pay_4711_1`) cannot host it, the way
 * it hosts svc-ledger. `createTestDatabase` moves the isolation boundary from
 * the schema to the DATABASE and creates `pay` under its real name inside it.
 * Every statement below, and every migration, is unchanged.
 *
 * The URL is the ADMIN one (`TEST_DATABASE_URL`), not `TEST_DATABASE_URL_PAY`:
 * creating a database needs CREATEDB, which the per-service roles deliberately
 * lack. It must still name a `*_test` database — `assertTestDatabase` refuses
 * anything else, and asks the server rather than trusting the string.
 */
const here = dirname(fileURLToPath(import.meta.url));

const drizzle = join(here, '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

const SECRET = 'svc-pay-user-money-test-secret-at-least-32-chars';
const USER = '11111111-1111-4111-8111-111111111111';
const OTHER_USER = '22222222-2222-4222-8222-222222222222';
const OPERATOR = '99999999-9999-4999-8999-999999999999';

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
      `H8a: svc-pay user money is PG-hard (no skip-green). ` +
        `TEST_DATABASE_URL unset and Testcontainers could not start ${H8A_IMAGE}: ${msg}`,
    );
  }
}

describe('svc-pay user money (source)', () => {
  it('H8a money suite is not skip-green (no postgresAvailable / describe.skip)', () => {
    const src = readFileSync(fileURLToPath(import.meta.url), 'utf8');
    expect(src).not.toMatch(/\bpostgresAvailable\s*\(/);
    expect(src).not.toMatch(/describe\.skip\s*\(/);
    expect(src).not.toMatch(/\bit\.skip\s*\(/);
  });
});

describe('svc-pay user money PG-hard', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql!: TestDatabase['sql'];
  let ledger: MemoryLedger;
  let chain: MemoryChain;
  let card: CardSandboxAdapter;
  let rails: RailRegistry;
  let money: UserMoneyService;

  beforeAll(async () => {
    const admin = await openH8aAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'pay', url: admin.url, migrations });
    sql = db.sql;
  }, 120_000);

  beforeEach(async () => {
    await sql`TRUNCATE pay.withdrawals, pay.deposits RESTART IDENTITY CASCADE`;
    ledger = new MemoryLedger();
    chain = new MemoryChain();
    card = new CardSandboxAdapter({ secret: SECRET, toleranceSeconds: 300 });
    rails = new RailRegistry([card, new CryptoNativeAdapter({ chain, secret: SECRET, minConfirmations: 6, toleranceSeconds: 300 })]);
    money = new UserMoneyService(sql, payLedgerOver(ledger), rails, { operatorCreditRails: ['card-sandbox'] });
  });

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);

  it('withdrawal completes using the same reserved connection when the pool has one slot', async () => {
    await deposit();
    if (!db) throw new Error('Native fixture absent');
    const single = postgres(db.url, { max: 1, onnotice: () => undefined });
    try {
      const service = new UserMoneyService(single, payLedgerOver(ledger), rails, { operatorCreditRails: ['card-sandbox'] });
      const sent = await service.withdraw({
        userId: USER,
        assetId: 'USDT',
        amount: amt('40'),
        rail: 'card-sandbox',
        destination: { kind: 'bank', ref: 'DE89370400440532013000' },
        clientRef: 'single-slot',
      });
      expect(sent.status).toBe('sent');
      expect(await availableOf()).toBe('60');
    } finally {
      await single.end({ timeout: 1 });
    }
  }, 5_000);

  it('lost ledger ACK then a later funds refusal preserves the original pending claim and key', async () => {
    await deposit();
    const realPost = ledger.post.bind(ledger);
    const seen: string[] = [];
    let state = 0;
    ledger.post = async (request) => {
      if (request.reason === 'withdraw.held') {
        seen.push(request.idempotencyKey);
        if (state++ === 0) {
          await realPost(request);
          throw new Error('ACK lost after remote commit');
        }
        if (state === 2) throw new LedgerError('later policy refusal', 'ledger.insufficient_funds');
      }
      return realPost(request);
    };
    await expect(withdraw()).rejects.toThrow('ACK lost');
    await expect(withdraw()).rejects.toThrow('later policy');
    const [pending] = await money.listWithdrawals(USER, 50);
    expect(pending).toMatchObject({ status: 'pending', attempts: 0, failureCode: null });
    expect(await holdOf(pending!.id, 0)).toBe('40');
    expect(await availableOf()).toBe('60');
    expect((await withdraw()).status).toBe('sent');
    expect(new Set(seen).size).toBe(1);
    expect(await availableOf()).toBe('60');
  });

  it('lost provider ACK: the retry asks the rail about the original key, settles once, and never pays again', async () => {
    await deposit();
    let calls = 0;
    const keys: string[] = [];
    const payout = card.payout.bind(card);
    card.payout = async (request) => {
      keys.push(request.settlementId);
      calls += 1;
      await payout(request);
      throw new Error('provider ACK lost');
    };
    await expect(withdraw()).rejects.toThrow('provider ACK lost');
    const [held] = await money.listWithdrawals(USER, 50);
    expect(held).toMatchObject({ status: 'held', attempts: 0, failureCode: null });
    expect(await holdOf(held!.id, 0)).toBe('40');
    expect(await availableOf()).toBe('60');
    const done = await withdraw();
    expect(done.status).toBe('sent');
    expect(done.railRef).toBeTruthy();
    expect(calls).toBe(1);
    expect(keys).toHaveLength(1);
    expect(await availableOf()).toBe('60');
    expect(await holdOf(held!.id, 0)).toBe('0');
    expect((await withdraw()).status).toBe('sent');
    expect(calls).toBe(1);
  });

  it('accepted provider receipt resumes settlement after lost ledger ACK without asking the provider again', async () => {
    await deposit();
    let railCalls = 0;
    const payout = card.payout.bind(card);
    card.payout = async (request) => {
      railCalls++;
      return payout(request);
    };
    const realPost = ledger.post.bind(ledger);
    let lost = false;
    ledger.post = async (request) => {
      const receipt = await realPost(request);
      if (request.reason === 'withdraw.settled' && !lost) {
        lost = true;
        throw new Error('settle ACK lost');
      }
      return receipt;
    };
    await expect(withdraw()).rejects.toThrow('settle ACK lost');
    expect((await withdraw()).status).toBe('sent');
    expect(railCalls).toBe(1);
  });

  it('native populated downgrade preserves dispatch history and original immutable terms', async () => {
    await deposit();
    const sent = await withdraw();
    await expect(sql`UPDATE pay.withdrawals SET amount='41' WHERE id=${sent.id}`).rejects.toMatchObject({ code: '23514' });
    const down = readFileSync(join(here, '..', 'drizzle', '0037_pay_withdrawal_rail_attempts.down.sql'), 'utf8');
    await expect(
      sql.begin(async (tx) => {
        await tx.unsafe(down);
      }),
    ).rejects.toThrow('history prevents downgrade');
    expect(await sql`SELECT outcome FROM pay.withdrawal_rail_attempts WHERE withdrawal_id=${sent.id}`).toMatchObject([
      { outcome: 'accepted' },
    ]);
    expect((await money.getWithdrawal(sent.id)).amount).toBe(amt('40'));
  });

  const deposit = (overrides: Partial<Parameters<UserMoneyService['credit']>[0]> = {}) =>
    money.credit({
      userId: USER,
      assetId: 'USDT',
      amount: amt('100'),
      rail: 'card-sandbox',
      railRef: 'psp_ref_1',
      creditedBy: OPERATOR,
      ...overrides,
    });

  const withdraw = (overrides: Partial<Parameters<UserMoneyService['withdraw']>[0]> = {}) =>
    money.withdraw({
      userId: USER,
      assetId: 'USDT',
      amount: amt('40'),
      rail: 'card-sandbox',
      destination: { kind: 'bank', ref: 'DE89370400440532013000' },
      clientRef: 'w-1',
      ...overrides,
    });

  const availableOf = async (userId = USER, assetId = 'USDT') =>
    formatAmount((await ledger.balance(userAvailable(userId, assetId))).amount);
  const boundaryOf = async (rail = 'card-sandbox', assetId = 'USDT') =>
    formatAmount((await ledger.balance(railBoundary(rail, assetId))).amount);
  const holdOf = async (withdrawalId: string, attempt: number, userId = USER, assetId = 'USDT') =>
    formatAmount((await ledger.balance(withdrawalHoldAccount(userId, assetId, `${withdrawalId}:${attempt}`))).amount);

  describe('deposit — value enters the book from a rail', () => {
    it('credits the user’s available balance, and the rail boundary carries the obligation', async () => {
      expect(await availableOf()).toBe('0');

      const record = await deposit();

      expect(record.status).toBe('credited');
      expect(await availableOf()).toBe('100');
      expect(await boundaryOf()).toBe('-100');
    });

    it('UNBLOCKS TRADING: an order-sized hold now succeeds where it could only fail before', async () => {
      await deposit({ amount: amt('100') });

      const { recipes } = await import('@intafaced/ledger-client');
      await expect(
        ledger.post(recipes.orderHold({ orderId: 'ord-1', userId: USER, assetId: 'USDT', amount: amt('60') })),
      ).resolves.toBeDefined();
      expect(await availableOf()).toBe('40');
    });

    it('is idempotent on (rail, railRef) — a redelivered webhook credits once', async () => {
      const first = await deposit();
      const second = await deposit();

      expect(second.id).toBe(first.id);
      expect(await availableOf()).toBe('100');
      const rows = await sql`SELECT id FROM pay.deposits`;
      expect(rows).toHaveLength(1);
    });

    it('REFUSES A REUSED RAIL REFERENCE THAT NAMES A DIFFERENT AMOUNT', async () => {
      await deposit({ amount: amt('5') });

      await expect(deposit({ amount: amt('500') })).rejects.toMatchObject({ code: 'pay.deposit_conflict' });
      expect(await availableOf()).toBe('5');
    });

    it('refuses a reused rail reference that names a different user or asset', async () => {
      await deposit();

      await expect(deposit({ userId: OTHER_USER })).rejects.toMatchObject({ code: 'pay.deposit_conflict' });
      await expect(deposit({ assetId: 'BTC' })).rejects.toMatchObject({ code: 'pay.deposit_conflict' });
      expect(await availableOf(OTHER_USER)).toBe('0');
    });

    it('records WHICH OPERATOR credited it', async () => {
      const record = await deposit();
      expect(record.creditedBy).toBe(OPERATOR);

      const rows = await sql<Array<{ credited_by: string }>>`SELECT credited_by FROM pay.deposits WHERE id = ${record.id}`;
      expect(rows[0]!.credited_by).toBe(OPERATOR);
    });

    it('refuses a rail that is not on the operator-credit list', async () => {
      await expect(deposit({ rail: 'crypto-native' })).rejects.toMatchObject({ code: 'pay.rail_not_creditable' });
      expect(await availableOf()).toBe('0');
    });

    it('refuses a rail that does not exist at all', async () => {
      await expect(deposit({ rail: 'not-a-rail' })).rejects.toMatchObject({ code: 'pay.rail_unknown' });
    });

    it('refuses a zero or negative amount before anything is claimed', async () => {
      await expect(deposit({ amount: 0n })).rejects.toMatchObject({ code: 'pay.invalid_amount' });
      await expect(deposit({ amount: -1n })).rejects.toMatchObject({ code: 'pay.invalid_amount' });
      expect(await sql`SELECT id FROM pay.deposits`).toHaveLength(0);
    });

    it('keeps 18 decimal places intact end to end', async () => {
      const record = await deposit({ amount: amt('0.000000000000000001'), railRef: 'dust' });
      expect(formatAmount(record.amount)).toBe('0.000000000000000001');
      expect(await availableOf()).toBe('0.000000000000000001');
    });

    it('resumes a deposit that was claimed but never booked', async () => {
      await sql`
        INSERT INTO pay.deposits (user_id, asset_id, amount, rail, rail_ref, credited_by, status)
        VALUES (${USER}, 'USDT', 100, 'card-sandbox', 'psp_ref_1', ${OPERATOR}, 'pending')
      `;
      expect(await availableOf()).toBe('0');

      const resumed = await deposit();

      expect(resumed.status).toBe('credited');
      expect(await availableOf()).toBe('100');
      expect(await sql`SELECT id FROM pay.deposits`).toHaveLength(1);
    });

    it('does not double-credit when the book already moved but the row says pending', async () => {
      await deposit();
      await sql`UPDATE pay.deposits SET status = 'pending'`;

      await deposit();

      expect(await availableOf()).toBe('100');
      expect(await boundaryOf()).toBe('-100');
    });
  });

  describe('withdrawal — value leaves the book through a rail', () => {
    beforeEach(async () => {
      await deposit({ amount: amt('100') });
    });

    it('moves available → hold → out, and leaves nothing behind', async () => {
      const record = await withdraw({ amount: amt('40') });

      expect(record.status).toBe('sent');
      expect(record.railRef).toBeTruthy();
      expect(await availableOf()).toBe('60');
      expect(await holdOf(record.id, 0)).toBe('0');
      expect(await boundaryOf()).toBe('-60');
    });

    it('HOLDS FIRST — the funds are out of `available` before the rail is asked', async () => {
      let availableDuringRail: string | null = null;
      const spy = new Proxy(card, {
        get(target, prop, receiver) {
          if (prop === 'payout') {
            return async (...args: Parameters<CardSandboxAdapter['payout']>) => {
              availableDuringRail = await availableOf();
              return target.payout(...args);
            };
          }
          return Reflect.get(target, prop, receiver);
        },
      });
      money = new UserMoneyService(sql, payLedgerOver(ledger), new RailRegistry([spy]), { operatorCreditRails: ['card-sandbox'] });

      await withdraw({ amount: amt('40') });

      expect(availableDuringRail).toBe('60');
    });

    it('uses a PURPOSE-KEYED hold, not the user’s one shared hold (P0-3)', async () => {
      const { recipes } = await import('@intafaced/ledger-client');
      await ledger.post(recipes.orderHold({ orderId: 'ord-1', userId: USER, assetId: 'USDT', amount: amt('50') }));

      const record = await withdraw({ amount: amt('40') });

      const orderHold = await ledger.balance({ ownerType: 'user', ownerId: USER, assetId: 'USDT', kind: 'hold', purpose: 'order:ord-1' });
      expect(formatAmount(orderHold.amount)).toBe('50');
      expect(record.status).toBe('sent');
      expect(await availableOf()).toBe('10');
    });

    it('REFUSES A WITHDRAWAL THE USER CANNOT AFFORD, before any rail is asked', async () => {
      await expect(withdraw({ amount: amt('500') })).rejects.toThrow(/insufficient/i);

      expect(await availableOf()).toBe('100');
      const rows = await sql<Array<{ status: string; failure_code: string }>>`SELECT status, failure_code FROM pay.withdrawals`;
      expect(rows[0]).toMatchObject({ status: 'pending', failure_code: null });
    });

    it('REVERSES THE HOLD when the rail refuses — the user gets their money back in the same call', async () => {
      card.failNext('bank.rejected', 'Beneficiary account closed');

      await expect(withdraw({ amount: amt('40') })).rejects.toMatchObject({ code: 'pay.rail_failed' });

      expect(await availableOf()).toBe('100');
      const record = (await money.listWithdrawals(USER, 50))[0]!;
      expect(record.status).toBe('failed');
      expect(record.failureCode).toBe('bank.rejected');
      expect(await holdOf(record.id, 0)).toBe('0');
    });

    it('REVERSES THE HOLD when the chain refuses a send before broadcast, and the books stay square (J-wallet-05 #8)', async () => {
      chain = new MemoryChain({ refuseAmount: amt('13') });
      rails = new RailRegistry([card, new CryptoNativeAdapter({ chain, secret: SECRET, minConfirmations: 6, toleranceSeconds: 300 })]);
      money = new UserMoneyService(sql, payLedgerOver(ledger), rails, { operatorCreditRails: ['card-sandbox'] });
      await deposit();
      const send = (clientRef: string, amount: string) =>
        withdraw({
          rail: 'crypto-native',
          amount: amt(amount),
          destination: { kind: 'crypto', ref: '0x52908400098527886E0F7030069857D2E4169EE7' },
          clientRef,
        });

      await expect(send('chain-refused', '13')).rejects.toMatchObject({ code: 'pay.rail_failed' });
      expect(await availableOf()).toBe('100');
      const [refused] = await money.listWithdrawals(USER, 50);
      expect(refused).toMatchObject({ status: 'failed', failureCode: 'rail.refused' });
      const journal = await sql<
        Array<{ outcome: string }>
      >`SELECT outcome FROM pay.withdrawal_rail_attempts WHERE withdrawal_id = ${refused!.id}`;
      expect(journal).toEqual([{ outcome: 'refused' }]);
      expect(await holdOf(refused!.id, 0)).toBe('0');
      expect(chain.totalSent('USDT')).toBe('0');
      expect(await boundaryOf('crypto-native')).toBe('0');

      expect((await send('chain-sent', '12')).status).toBe('sent');
      expect(await availableOf()).toBe('88');
      expect(chain.totalSent('USDT')).toBe('12');
    });

    it('durable refusal before failure-code interruption resumes original reversal without another rail call', async () => {
      let railCalls = 0;
      const payout = card.payout.bind(card);
      card.payout = async (request) => {
        railCalls++;
        return payout(request);
      };
      await sql.unsafe(`
        CREATE FUNCTION pay.interrupt_refusal_code() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          IF NEW.status = 'held' AND NEW.failure_code IS NOT NULL THEN
            RAISE EXCEPTION 'failure-code write interrupted';
          END IF;
          RETURN NEW;
        END $$;
        CREATE TRIGGER interrupt_refusal_code BEFORE UPDATE ON pay.withdrawals
          FOR EACH ROW EXECUTE FUNCTION pay.interrupt_refusal_code();
      `);
      card.failNext('bank.rejected', 'Beneficiary account closed');
      try {
        await expect(withdraw()).rejects.toThrow('failure-code write interrupted');
      } finally {
        await sql.unsafe('DROP TRIGGER interrupt_refusal_code ON pay.withdrawals; DROP FUNCTION pay.interrupt_refusal_code()');
      }
      const [original] = await money.listWithdrawals(USER, 50);
      expect(original).toMatchObject({ status: 'held', attempts: 0, failureCode: null });
      expect(await sql`SELECT outcome FROM pay.withdrawal_rail_attempts WHERE withdrawal_id=${original!.id}`).toMatchObject([
        { outcome: 'refused' },
      ]);
      expect(await holdOf(original!.id, 0)).toBe('40');
      expect(await availableOf()).toBe('60');

      const realPost = ledger.post.bind(ledger);
      const reversalKeys: string[] = [];
      let loseAck = true;
      ledger.post = async (request) => {
        const receipt = await realPost(request);
        if (request.reason === 'withdraw.reversed') {
          reversalKeys.push(request.idempotencyKey);
          if (loseAck) {
            loseAck = false;
            throw new Error('reverse ACK lost');
          }
        }
        return receipt;
      };
      await expect(withdraw()).rejects.toThrow('reverse ACK lost');
      expect((await money.listWithdrawals(USER, 50))[0]).toMatchObject({
        id: original!.id,
        status: 'held',
        attempts: 0,
        amount: original!.amount,
        failureCode: null,
      });
      await expect(withdraw()).rejects.toMatchObject({ code: 'pay.rail_failed' });
      expect((await money.listWithdrawals(USER, 50))[0]).toMatchObject({
        id: original!.id,
        status: 'failed',
        attempts: 1,
        failureCode: 'rail.failed',
      });
      expect(railCalls).toBe(1);
      expect(reversalKeys).toHaveLength(2);
      expect(new Set(reversalKeys).size).toBe(1);
      expect(reversalKeys[0]).toBe(`withdraw.reverse:${original!.id}:0`);
      expect(await holdOf(original!.id, 0)).toBe('0');
      expect(await availableOf()).toBe('100');
    });

    it('L3-1 recovers when failure_code is stamped on held before reverse finishes', async () => {
      const clientRef = 'w-l3-1';
      const rows = await sql<Array<{ id: string }>>`
        INSERT INTO pay.withdrawals (user_id, asset_id, amount, rail, destination, client_ref, status, attempts)
        VALUES (
          ${USER}, 'USDT', ${'40'}::numeric, 'card-sandbox',
          ${sql.json({ kind: 'bank', ref: 'DE89370400440532013000' })}, ${clientRef}, 'held', 0
        )
        RETURNING id
      `;
      const id = rows[0]!.id;
      await ledger.post(
        recipes.withdrawHold({
          userId: USER,
          assetId: 'USDT',
          amount: amt('40'),
          rail: 'card-sandbox',
          withdrawalId: `${id}:0`,
        }),
      );
      await sql`
        UPDATE pay.withdrawals SET failure_code = 'bank.rejected', updated_at = now() WHERE id = ${id}
      `;
      await sql`INSERT INTO pay.withdrawal_rail_attempts(withdrawal_id, attempt, outcome) VALUES (${id}, 0, 'refused')`;
      expect(await holdOf(id, 0)).toBe('40');
      expect(await availableOf()).toBe('60');

      await expect(withdraw({ amount: amt('40'), clientRef })).rejects.toMatchObject({
        code: 'pay.rail_failed',
      });

      const recovered = (await money.listWithdrawals(USER, 50))[0]!;
      expect(recovered.status).toBe('failed');
      expect(recovered.failureCode).toBe('bank.rejected');
      expect(recovered.attempts).toBe(1);
      expect(await holdOf(id, 0)).toBe('0');
      expect(await availableOf()).toBe('100');
    });

    it('advances the attempt counter on refusal, so the retry does not reuse a released hold', async () => {
      card.failNext('bank.rejected', 'Beneficiary account closed');
      await expect(withdraw()).rejects.toMatchObject({ code: 'pay.rail_failed' });

      const failed = (await money.listWithdrawals(USER, 50))[0]!;
      expect(failed.attempts).toBe(1);

      const retried = await withdraw();
      expect(retried.status).toBe('sent');
      expect(await availableOf()).toBe('60');
      expect(await holdOf(retried.id, 0)).toBe('0');
      expect(await holdOf(retried.id, 1)).toBe('0');
    });

    it('is idempotent on clientRef — a retried request resumes, it does not debit twice', async () => {
      const first = await withdraw({ clientRef: 'w-42' });
      const second = await withdraw({ clientRef: 'w-42' });

      expect(second.id).toBe(first.id);
      expect(second.status).toBe('sent');
      expect(await availableOf()).toBe('60');
      expect(await sql`SELECT id FROM pay.withdrawals`).toHaveLength(1);
    });

    it('replays a sent withdrawal when the rail is marked down and refuses a new clientRef', async () => {
      let payouts = 0;
      const realPayout = card.payout.bind(card);
      card.payout = async (request) => {
        payouts += 1;
        return realPayout(request);
      };

      const sent = await withdraw({ clientRef: 'w-replay-health' });
      expect(sent.status).toBe('sent');
      expect(sent.railRef).toBeTruthy();
      expect(payouts).toBe(1);

      card.setHealthy(false);

      const replay = await withdraw({ clientRef: 'w-replay-health' });
      expect(replay.id).toBe(sent.id);
      expect(replay.status).toBe('sent');
      expect(replay.railRef).toBe(sent.railRef);
      expect(payouts).toBe(1);

      await expect(withdraw({ clientRef: 'w-fresh-blocked' })).rejects.toMatchObject({
        code: 'pay.rail_failed',
        detail: { failureCode: 'rail.marked_down' },
      });
      expect(payouts).toBe(1);
      expect(await availableOf()).toBe('60');
      const still = await money.getWithdrawal(sent.id);
      expect(still.status).toBe('sent');
      expect(still.railRef).toBe(sent.railRef);
    });

    it('a refused fresh withdrawal leaves no row', async () => {
      card.setHealthy(false);
      await expect(withdraw({ clientRef: 'w-fresh-blocked' })).rejects.toMatchObject({
        code: 'pay.rail_failed',
        detail: { failureCode: 'rail.marked_down' },
      });
      expect(await sql`SELECT id FROM pay.withdrawals WHERE client_ref = 'w-fresh-blocked'`).toHaveLength(0);
      expect(await availableOf()).toBe('100');
    });

    it('a rail that goes down after the hold reverses the hold and sends nothing', async () => {
      const before = await availableOf();
      let payouts = 0;
      const realPayout = card.payout.bind(card);
      card.payout = async (request) => {
        payouts += 1;
        return realPayout(request);
      };
      const realPost = ledger.post.bind(ledger);
      ledger.post = async (request) => {
        const receipt = await realPost(request);
        if (request.reason === 'withdraw.held') card.setHealthy(false);
        return receipt;
      };

      await expect(withdraw({ clientRef: 'w-down-after-hold' })).rejects.toMatchObject({
        code: 'pay.rail_failed',
        detail: { failureCode: 'rail.marked_down' },
      });
      expect(payouts).toBe(0);
      expect(await availableOf()).toBe(before);
      const [row] = await sql<Array<{ status: string; failure_code: string | null }>>`
        SELECT status, failure_code FROM pay.withdrawals WHERE client_ref = 'w-down-after-hold'
      `;
      expect(row).toMatchObject({ status: 'failed', failure_code: 'rail.marked_down' });
    });

    it('recovery of a held withdrawal whose rail never received it reverses once on a blocked rail without paying again', async () => {
      let payouts = 0;
      const realPayout = card.payout.bind(card);
      card.payout = async () => {
        payouts += 1;
        throw new Error('rail timed out');
      };

      await expect(withdraw({ clientRef: 'w-unknown-dispatch' })).rejects.toThrow('rail timed out');
      expect(payouts).toBe(1);
      const [held] = await sql<Array<{ id: string; status: string }>>`
        SELECT id, status FROM pay.withdrawals WHERE client_ref = 'w-unknown-dispatch'
      `;
      expect(held).toMatchObject({ status: 'held' });
      expect(await sql`SELECT outcome FROM pay.withdrawal_rail_attempts WHERE withdrawal_id = ${held!.id}`).toMatchObject([
        { outcome: 'requested' },
      ]);
      expect(await availableOf()).toBe('60');

      card.setHealthy(false);
      card.payout = async (request) => {
        payouts += 1;
        return realPayout(request);
      };

      await expect(withdraw({ clientRef: 'w-unknown-dispatch' })).rejects.toMatchObject({ code: 'pay.rail_failed' });
      expect(payouts).toBe(1);
      expect((await money.getWithdrawal(held!.id)).status).toBe('failed');
      expect(await availableOf()).toBe('100');
    });

    it('refuses a reused clientRef that names different money', async () => {
      await withdraw({ clientRef: 'w-42', amount: amt('40') });

      await expect(withdraw({ clientRef: 'w-42', amount: amt('50') })).rejects.toMatchObject({ code: 'pay.withdrawal_conflict' });
      await expect(withdraw({ clientRef: 'w-42', destination: { kind: 'bank', ref: 'NL91ABNA0417164300' } })).rejects.toMatchObject({
        code: 'pay.withdrawal_conflict',
      });
      expect(await availableOf()).toBe('60');
    });

    it('resumes a withdrawal stuck in `held` and finishes it, without holding twice', async () => {
      const { recipes } = await import('@intafaced/ledger-client');
      const rows = await sql<Array<{ id: string }>>`
        INSERT INTO pay.withdrawals (user_id, asset_id, amount, rail, destination, client_ref, status)
        VALUES (${USER}, 'USDT', 40, 'card-sandbox', ${sql.json({ kind: 'bank', ref: 'DE89370400440532013000' } as never)}, 'w-1', 'held')
        RETURNING id
      `;
      const id = rows[0]!.id;
      await ledger.post(
        recipes.withdrawHold({ userId: USER, assetId: 'USDT', amount: amt('40'), rail: 'card-sandbox', withdrawalId: `${id}:0` }),
      );

      expect(await availableOf()).toBe('60');
      expect(await holdOf(id, 0)).toBe('40');

      const resumed = await withdraw();

      expect(resumed.id).toBe(id);
      expect(resumed.status).toBe('sent');
      expect(await availableOf()).toBe('60');
      expect(await holdOf(id, 0)).toBe('0');
      expect(await boundaryOf()).toBe('-60');
    });

    it('squares the book when the rail already sent but the settle never posted', async () => {
      const record = await withdraw();
      expect(record.status).toBe('sent');
      const before = await boundaryOf();

      const again = await withdraw();
      expect(again.status).toBe('sent');
      expect(again.id).toBe(record.id);
      expect(await boundaryOf()).toBe(before);
      expect(await availableOf()).toBe('60');
    });

    it('refuses a rail that cannot pay out, before a row exists', async () => {
      await expect(withdraw({ rail: 'not-a-rail' })).rejects.toThrow(/No rail adapter/);
      expect(await sql`SELECT id FROM pay.withdrawals`).toHaveLength(0);
      expect(await availableOf()).toBe('100');
    });

    it('refuses a zero or negative amount before anything is claimed', async () => {
      await expect(withdraw({ amount: 0n })).rejects.toMatchObject({ code: 'pay.invalid_amount' });
      await expect(withdraw({ amount: -1n })).rejects.toMatchObject({ code: 'pay.invalid_amount' });
      expect(await sql`SELECT id FROM pay.withdrawals`).toHaveLength(0);
    });

    it('reads the withdrawable balance from the LEDGER, not from these tables', async () => {
      await withdraw({ amount: amt('40') });
      expect(formatAmount(await money.availableBalance(USER, 'USDT'))).toBe('60');
    });

    it('does not find another user’s withdrawal by id', async () => {
      const record = await withdraw();
      expect((await money.getWithdrawal(record.id)).userId).toBe(USER);
      expect(await money.listWithdrawals(OTHER_USER, 50)).toHaveLength(0);
    });

    it('reports a missing withdrawal rather than returning nothing', async () => {
      await expect(money.getWithdrawal('00000000-0000-4000-8000-000000000000')).rejects.toBeInstanceOf(PayError);
    });
  });

  describe('double submit — the same key arriving twice at once', () => {
    it('CREDITS ONCE when a webhook is redelivered concurrently', async () => {
      const [a, b] = await Promise.all([deposit({ amount: amt('100') }), deposit({ amount: amt('100') })]);

      expect(b.id).toBe(a.id);
      expect(await availableOf()).toBe('100');
      expect(await boundaryOf()).toBe('-100');
      expect(await sql`SELECT id FROM pay.deposits`).toHaveLength(1);
    });

    it('DEBITS ONCE when a withdrawal is submitted twice at once', async () => {
      await deposit({ amount: amt('100') });

      const results = await Promise.allSettled([
        withdraw({ amount: amt('40'), clientRef: 'w-race' }),
        withdraw({ amount: amt('40'), clientRef: 'w-race' }),
      ]);

      expect(await availableOf()).toBe('60');
      expect(await boundaryOf()).toBe('-60');
      expect(await sql`SELECT id FROM pay.withdrawals`).toHaveLength(1);

      expect(results.filter((r) => r.status === 'fulfilled').length).toBeGreaterThanOrEqual(1);

      const record = (await money.listWithdrawals(USER, 50))[0]!;
      expect(record.status).toBe('sent');
      expect(await holdOf(record.id, 0)).toBe('0');
      expect(await holdOf(record.id, 1)).toBe('0');
    });

    it('PAYS THE RAIL ONCE, not twice, when both submissions reach it', async () => {
      await deposit({ amount: amt('100') });

      const payoutKeys: string[] = [];
      const spy = new Proxy(card, {
        get(target, prop, receiver) {
          if (prop === 'payout') {
            return async (...args: Parameters<CardSandboxAdapter['payout']>) => {
              payoutKeys.push(args[0]!.settlementId);
              return target.payout(...args);
            };
          }
          return Reflect.get(target, prop, receiver);
        },
      });
      money = new UserMoneyService(sql, payLedgerOver(ledger), new RailRegistry([spy]), { operatorCreditRails: ['card-sandbox'] });

      await Promise.allSettled([
        withdraw({ amount: amt('40'), clientRef: 'w-race-2' }),
        withdraw({ amount: amt('40'), clientRef: 'w-race-2' }),
      ]);

      expect(new Set(payoutKeys).size).toBe(1);
      expect(await availableOf()).toBe('60');
    });

    it('refuses the second submission when the two disagree about the money', async () => {
      await deposit({ amount: amt('100') });

      const results = await Promise.allSettled([
        withdraw({ amount: amt('40'), clientRef: 'w-race-3' }),
        withdraw({ amount: amt('50'), clientRef: 'w-race-3' }),
      ]);

      const rejected = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
      expect(rejected).toHaveLength(1);
      expect(rejected[0]!.reason).toMatchObject({ code: 'pay.withdrawal_conflict' });
      expect(await sql`SELECT id FROM pay.withdrawals`).toHaveLength(1);
    });

    it('keeps two DIFFERENT client references independent under concurrency', async () => {
      await deposit({ amount: amt('100') });

      await Promise.all([withdraw({ amount: amt('30'), clientRef: 'w-indep-a' }), withdraw({ amount: amt('20'), clientRef: 'w-indep-b' })]);

      expect(await availableOf()).toBe('50');
      expect(await sql`SELECT id FROM pay.withdrawals`).toHaveLength(2);
    });

    it('does not let two concurrent submissions overdraw the user', async () => {
      await deposit({ amount: amt('100') });

      const results = await Promise.allSettled([
        withdraw({ amount: amt('80'), clientRef: 'w-over-a' }),
        withdraw({ amount: amt('80'), clientRef: 'w-over-b' }),
      ]);

      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(await availableOf()).toBe('20');
      const failed = (await money.listWithdrawals(USER, 50)).find((w) => w.status === 'pending');
      expect(failed?.failureCode).toBeNull();
    });

    it('REFUSES A SANDBOX RAIL UNDER live-only, before a row or a hold exists', async () => {
      await deposit({ amount: amt('100') });
      money = new UserMoneyService(sql, payLedgerOver(ledger), rails, {
        operatorCreditRails: ['card-sandbox'],
        valueMovement: 'live-only',
      });

      await expect(withdraw({ amount: amt('40'), clientRef: 'w-sandbox' })).rejects.toMatchObject({ code: 'pay.rail_not_live' });

      expect(await availableOf()).toBe('100');
      expect(await sql`SELECT id FROM pay.withdrawals`).toHaveLength(0);
    });
  });

  describe('register → deposit → trade → withdraw, in the book', () => {
    it('conserves value across the whole journey', async () => {
      await deposit({ amount: amt('100'), railRef: 'psp_in' });

      const { recipes } = await import('@intafaced/ledger-client');
      await ledger.post(recipes.orderHold({ orderId: 'ord-9', userId: USER, assetId: 'USDT', amount: amt('30') }));
      await ledger.post(recipes.orderHoldRelease({ orderId: 'ord-9', userId: USER, assetId: 'USDT', amount: amt('30') }));

      await withdraw({ amount: amt('100'), clientRef: 'w-out' });

      expect(await availableOf()).toBe('0');
      expect(await boundaryOf()).toBe('0');
    });
  });
});
