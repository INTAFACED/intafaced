import postgres from 'postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb } from './drizzle.js';
import { createTestDatabase, postgresAvailable, type TestDatabase } from './testing.js';

const ADMIN = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
const live = await postgresAvailable(ADMIN);

/**
 * What is left when a connection ends in the middle of a piece of work: nothing of it, and a pool that still answers. Version 3 of the driver did
 * not promise that.
 */
describe.skipIf(!live)('a connection that ends during a transaction', () => {
  let db: TestDatabase;
  let pool: ReturnType<typeof createDb>;
  beforeAll(async () => {
    db = await createTestDatabase({ service: 'cut', url: ADMIN });
    await db.sql`CREATE TABLE cut.steps (step text NOT NULL)`;
  });
  afterAll(async () => db.drop());
  beforeEach(async () => {
    await db.sql`TRUNCATE cut.steps`;
    pool = createDb({ url: db.url, schema: 'cut', max: 2 }, {});
    return async () => pool.close();
  });

  const steps = async () => (await db.sql<{ step: string }[]>`SELECT step FROM cut.steps ORDER BY step`).map((row) => row.step);
  const end = async (line: postgres.ISql) => {
    const [own] = await line<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
    await db.sql`SELECT pg_terminate_backend(${own!.pid})`;
  };
  /** Others use the pool meanwhile, so that the ended connection is open again before the work goes on. */
  const othersAsk = async () => {
    for (let round = 0; round < 20; round += 1) {
      await Promise.allSettled([pool.sql`SELECT pg_sleep(0.01)`, pool.sql`SELECT pg_sleep(0.01)`]);
    }
  };
  const answers = async () => Promise.all(Array.from({ length: 4 }, async () => (await pool.sql<{ n: number }[]>`SELECT 1 AS n`)[0]?.n));

  // Catches: the second write of a failed transaction goes through alone, outside of any transaction.
  it('nothing of the work is written, however late it goes on, and the pool answers', async () => {
    for (let round = 0; round < 3; round += 1) {
      let late: Promise<unknown> = Promise.resolve();
      const transaction = pool.sql.begin((tx) => {
        const work = (async () => {
          await tx`INSERT INTO cut.steps VALUES ('first')`;
          await end(tx);
          await othersAsk();
          await tx`INSERT INTO cut.steps VALUES ('second')`;
        })();
        late = work.catch((error: unknown) => error);
        return work;
      });
      await expect(transaction).rejects.toThrow();
      expect(await late).toBeInstanceOf(Error);
      expect(await steps()).toEqual([]);
      expect(await answers()).toEqual([1, 1, 1, 1]);
    }
  }, 30_000);

  // Catches: a reserved connection that has ended is given back and mixes itself into the transaction of somebody else.
  it('a reserved connection refuses everything from then on, and giving it back harms nobody', async () => {
    for (let round = 0; round < 3; round += 1) {
      const line = await pool.sql.reserve();
      await line`SELECT 1`;
      await end(line);
      await othersAsk();
      await expect(Promise.resolve(line`INSERT INTO cut.steps VALUES ('late')`)).rejects.toThrow();
      const others = Array.from({ length: 4 }, async (_, i) =>
        pool.sql.begin(async (tx) => {
          const seen = async () => (await tx<{ id: string }[]>`SELECT pg_current_xact_id()::text AS id`)[0]?.id;
          const before = await seen();
          if (i === 0) line.release();
          await db.sql`SELECT pg_sleep(0.02)`;
          return before === (await seen());
        }),
      );
      expect(await Promise.all(others)).toEqual([true, true, true, true]);
      expect(await steps()).toEqual([]);
      expect(await answers()).toEqual([1, 1, 1, 1]);
    }
  }, 30_000);

  // Catches: a reserved connection that is never handed over once the pool has closed its idle ones.
  it('after a quiet time a connection can still be reserved', async () => {
    const quiet = createDb({ url: db.url, schema: 'cut', max: 2, idleTimeoutSeconds: 1 }, {});
    try {
      await quiet.sql`SELECT 1`;
      // oxlint-disable-next-line garden/no-real-clock-wait-in-tests -- the driver closes a real idle connection by its own clock, and says so nowhere
      await new Promise((resolve) => setTimeout(resolve, 2_500));
      const line = await quiet.sql.reserve();
      expect(await line`SELECT 1 AS n`).toEqual([{ n: 1 }]);
      line.release();
    } finally {
      await quiet.close();
    }
  }, 15_000);
});
