import type { Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { claimRow, takesRowLock, UnlockedClaimError } from './claim.js';
import { createTestDb, postgresAvailable, type TestDb } from './testing.js';

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
const live = await postgresAvailable(URL);

describe('what counts as a row lock', () => {
  it.each([
    "SELECT balance FROM pots WHERE id = 'a' FOR UPDATE",
    "SELECT balance FROM pots -- it's the pot\n WHERE id = $1 for no key update",
    "SELECT '--' AS dash FROM pots FOR SHARE",
  ])('%s takes one', (sql) => {
    expect(takesRowLock(sql)).toBe(true);
  });

  it.each([
    'SELECT balance FROM pots -- read it FOR UPDATE',
    'SELECT balance FROM pots /* FOR\n UPDATE */ WHERE id = $1',
    "SELECT balance FROM pots WHERE note = 'it''s FOR UPDATE'",
    'SELECT balance AS "FOR UPDATE" FROM pots',
  ])('%s only mentions one', (sql) => {
    expect(takesRowLock(sql)).toBe(false);
  });
});

function gate(): { readonly wait: Promise<void>; readonly open: () => void } {
  let open = (): void => undefined;
  const wait = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { wait, open };
}

async function someoneWaitsOnTheLock(probe: Sql): Promise<void> {
  for (let i = 0; i < 500; i++) {
    const [row] = await probe<{ n: number }[]>`
      SELECT count(*)::int AS n FROM pg_stat_activity
       WHERE wait_event_type = 'Lock' AND pid <> pg_backend_pid() AND query ILIKE '%FROM pots%'
    `;
    if ((row?.n ?? 0) > 0) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  throw new Error('no second writer ever waited on the row lock');
}

describe.skipIf(!live)('claimRow', () => {
  let db: TestDb;
  let probe: Sql;
  beforeAll(async () => {
    db = await createTestDb({
      service: 'claim',
      url: URL,
      migrations: ['CREATE TABLE pots (id text PRIMARY KEY, balance numeric NOT NULL)'],
    });
    probe = db.sql;
  });
  afterAll(async () => {
    await db?.drop();
  });

  const reset = async (): Promise<void> => {
    await db.sql`DELETE FROM pots`;
    await db.sql`INSERT INTO pots (id, balance) VALUES ('a', 100)`;
  };
  const balance = async (): Promise<string> =>
    (await db.sql<{ balance: string }[]>`SELECT balance::text FROM pots WHERE id = 'a'`)[0]!.balance;

  it("through claimRow the second writer waits for the lock and decides from the first one's write", async () => {
    await reset();
    const firstLocked = gate();
    const secondWaits = gate();
    const take = (onLocked: () => Promise<void>) =>
      claimRow(db.sql, {
        lock: (tx) => tx<{ balance: string }[]>`SELECT balance::text FROM pots WHERE id = 'a' FOR UPDATE`,
        decide: async ([row], tx) => {
          await onLocked();
          const next = Number(row!.balance) - 10;
          await tx`UPDATE pots SET balance = ${next} WHERE id = 'a'`;
          return next;
        },
      });
    const first = take(async () => {
      firstLocked.open();
      await secondWaits.wait;
    });
    await firstLocked.wait;
    const second = take(async () => undefined);
    await someoneWaitsOnTheLock(probe);
    secondWaits.open();
    expect(await first).toBe(90);
    expect(await second).toBe(80);
    expect(await balance()).toBe('80');
  });

  it('refuses a lock query that takes no row lock, before it runs', async () => {
    await reset();
    let decided = false;
    await expect(
      claimRow(db.sql, {
        lock: (tx) => tx`SELECT balance FROM pots WHERE id = 'a'`,
        decide: async () => {
          decided = true;
        },
      }),
    ).rejects.toBeInstanceOf(UnlockedClaimError);
    expect(decided).toBe(false);
  });

  it("runs inside a caller's transaction, whose rollback undoes its write", async () => {
    await reset();
    await expect(
      db.sql.begin(async (tx) => {
        await claimRow(tx, {
          lock: (t) => t`SELECT balance FROM pots WHERE id = 'a' FOR UPDATE`,
          decide: async (_rows, t) => {
            await t`UPDATE pots SET balance = 0 WHERE id = 'a'`;
          },
        });
        throw new Error('rolled back');
      }),
    ).rejects.toThrow('rolled back');
    expect(await balance()).toBe('100');
  });

  it('gives up on a held lock after lockTimeoutMs', async () => {
    await reset();
    const held = gate();
    const release = gate();
    const holder = db.sql.begin(async (tx) => {
      await tx`SELECT 1 FROM pots WHERE id = 'a' FOR UPDATE`;
      held.open();
      await release.wait;
    });
    await held.wait;
    await expect(
      claimRow(db.sql, {
        lock: (tx) => tx`SELECT balance FROM pots WHERE id = 'a' FOR UPDATE`,
        decide: async () => 'never',
        lockTimeoutMs: 50,
      }),
    ).rejects.toMatchObject({ code: '55P03' });
    release.open();
    await holder;
  });
});
