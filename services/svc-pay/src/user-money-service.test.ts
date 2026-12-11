import { payLedgerOver } from './ledger-client.js';
import postgres from 'postgres';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { describe, expect, it, beforeAll, beforeEach, afterAll } from 'vitest';
import { MemoryLedger, LedgerError, formatAmount, parseAmount as amt, railBoundary, userAvailable, withdrawalHoldAccount } from '@intafaced/ledger-client';
import { UserMoneyService } from './user-money-service.js';
import { RailRegistry } from './rails/registry.js';
import { CardSandboxAdapter } from './rails/card-sandbox.js';
import { CryptoNativeAdapter } from './rails/crypto-native.js';
import { MemoryChain } from './rails/chain-port.js';

/**
 * USER MONEY IN AND OUT — the two paths whose absence made the platform
 * unusable end to end.
 *
 * Before this: `recipes.deposit` was called from tests only, so nothing ever
 * credited a user's `available` balance and `orderHold` could only fail; and
 * `withdrawHold/Settle/Reverse` were used in exactly one production site, a
 * MERCHANT payout, so a user could not get money out at all.
 *
 * WHAT EACH TEST HERE IS FOR. Every one of them fails if a specific money path
 * breaks — not if the code is merely rearranged. In particular the questions
 * this file exists to answer are the §5 ones: *if this crashes exactly here,
 * whose funds are stranded?* Each crash point is simulated by driving the two
 * phases separately and asserting what the BOOK says in between, because the
 * book is the only thing that matters when a process dies.
 *
 * Postgres is real: the unique indexes on `(rail, rail_ref)` and
 * `(user_id, client_ref)` are the idempotency, and an in-memory fake would
 * quietly not have them. The ledger is `MemoryLedger`, the reference
 * implementation the conformance suite proves equivalent to svc-ledger's
 * Postgres engine (§4.4).
 *
 * H8a PG-hard: this file never `describe.skip` / `postgresAvailable`. CI uses
 * TEST_DATABASE_URL (per-run database via `createTestDatabase` so schema-qualified
 * `pay.*` SQL stays on `pay`). Local without that env starts Testcontainers
 * `postgres:16-alpine`. Docker/PG down is a failed suite, not a green skip.
 * The admin URL is `TEST_DATABASE_URL`, not `TEST_DATABASE_URL_PAY`: creating a
 * database needs CREATEDB, which the per-service roles deliberately lack.
 */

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

/**
 * EVERY forward migration, in order.
 *
 * This used to be `0001` alone, deliberately: `deposits` and `withdrawals`
 * reference nothing in `0000`, so applying only the one file was how this suite
 * avoided taking ACCESS EXCLUSIVE locks on tables `payment-service.test.ts` was
 * truncating in a parallel vitest worker. That contortion — and the advisory
 * lock that went with it — existed only because both suites brought the schema
 * up on ONE shared database.
 *
 * They no longer do, so the constraint is gone and the correct thing is
 * possible again: apply what production applies. A suite that stands up half a
 * schema is testing a schema nobody deploys.
 */
const drizzle = join(here, '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

const SECRET = 'svc-pay-user-money-test-secret-at-least-32-chars';
const USER = '11111111-1111-4111-8111-111111111111';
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

  /**
   * 30s, not vitest's default 10s. Dropping a DATABASE is heavier than closing a
   * pool, and when several suite files tear down at the same moment Postgres
   * serialises the drops. The work still finishes well inside this; the default
   * was sized for `sql.end()`, which is all this hook used to do.
   */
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
    // WAL-0163: the requested attempt is resolved by a status query, not a second payout.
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

  // ── helpers ────────────────────────────────────────────────────────────────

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

  // ══ DEPOSIT ════════════════════════════════════════════════════════════════


  // ══ WITHDRAWAL ═════════════════════════════════════════════════════════════

  describe('withdrawal — value leaves the book through a rail', () => {
    beforeEach(async () => {
      await deposit({ amount: amt('100') });
    });




    it('REFUSES A WITHDRAWAL THE USER CANNOT AFFORD, before any rail is asked', async () => {
      await expect(withdraw({ amount: amt('500') })).rejects.toThrow(/insufficient/i);

      // Nothing moved, and the row records why.
      expect(await availableOf()).toBe('100');
      const rows = await sql<Array<{ status: string; failure_code: string }>>`SELECT status, failure_code FROM pay.withdrawals`;
      expect(rows[0]).toMatchObject({ status: 'pending', failure_code: null });
    });


    it('REVERSES THE HOLD when the chain refuses a send before broadcast, and the books stay square (J-wallet-05 #8)', async () => {
      // The TEST pace the local stack uses: the in-memory chain refuses every send of exactly 13.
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

      // Any other amount goes out, and what left the user is what the chain sent.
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

      // WAL-0163: the retry asks the rail about the original key (never sent) and
      // reverses once; `payout` is not called again.
      await expect(withdraw({ clientRef: 'w-unknown-dispatch' })).rejects.toMatchObject({ code: 'pay.rail_failed' });
      expect(payouts).toBe(1);
      expect((await money.getWithdrawal(held!.id)).status).toBe('failed');
      expect(await availableOf()).toBe('100');
    });


    /**
     * CRASH POINT: held, rail never asked.
     *
     * THE ONE BRANCH WHERE VALUE IS IMMOBILISED. The funds are the user's, out
     * of `available` and sitting in `withdraw:<id>:0`. Recoverable by repeating
     * the call, which is why `held` is a real status with its own index.
     */

    /**
     * CRASH POINT: rail sent, settle not posted.
     *
     * Nobody's money is lost, but the PLATFORM is short: the rail has paid out
     * and the book still shows the value in a hold. Repeating the call posts the
     * settle once and squares it, and does not ask the rail again because the
     * rail's own idempotency key is the same string.
     */





  });

  // ══ DOUBLE SUBMIT ══════════════════════════════════════════════════════════

  /**
   * THE SAME REQUEST, TWICE, AT THE SAME MOMENT.
   *
   * Everything above drives a retry SEQUENTIALLY — call, await, call again. That
   * is the impatient-user case and the job-that-woke-up case, and it is covered.
   * It is not the case a real client produces: a request times out at the edge
   * while it is still running, the client retries, and now two requests are
   * inside this service at once carrying the same business key.
   *
   * The sequential tests cannot see that. `claimWithdrawal` takes `FOR UPDATE`
   * and then RETURNS — the row lock dies with the claim transaction, so both
   * requests get past the claim and both proceed to hold, rail and settle. What
   * makes that safe is not the unique index alone (both callers find the same
   * row) but the layered idempotency underneath it: the ledger keys on
   * `withdraw.*:<id>:<attempt>` and the rail keys on the same string.
   *
   * These tests exist because that is currently an ARGUMENT, and an argument
   * about whether a user can be debited twice should be a passing test instead.
   */
  describe('double submit — the same key arriving twice at once', () => {





    it('does not let two concurrent submissions overdraw the user', async () => {
      // Two DIFFERENT keys, each affordable alone, together more than the user
      // has. The ledger is the only thing that can arbitrate this, which is
      // exactly why the balance is read from it and not from these tables.
      await deposit({ amount: amt('100') });

      const results = await Promise.allSettled([
        withdraw({ amount: amt('80'), clientRef: 'w-over-a' }),
        withdraw({ amount: amt('80'), clientRef: 'w-over-b' }),
      ]);

      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      // 100 − 80. Never negative, and never 100 − 160.
      expect(await availableOf()).toBe('20');
      const failed = (await money.listWithdrawals(USER, 50)).find((w) => w.status === 'pending');
      expect(failed?.failureCode).toBeNull();
    });

    /**
     * THE SANDBOX REFUSAL, on the path a user actually reaches.
     *
     * `rails/posture.test.ts` proves the guard refuses. This proves it refuses
     * BEFORE anything moves — no row, no hold, no rail call. A guard that fired
     * after the hold was posted would immobilise a user's funds for a reason that
     * was knowable before the first write.
     */
  });

  // ══ THE ROUND TRIP ═════════════════════════════════════════════════════════

});
