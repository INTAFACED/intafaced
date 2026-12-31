import { afterEach, expect, it, vi } from 'vitest';
import { createTradeDatabase } from './trade-database.testkit.js';

afterEach(() => vi.unstubAllEnvs());

// Catches a bad override being silently redirected to a different database, or included in the diagnostic.
it.each([
  undefined,
  '  ',
  'not-a-url',
  'https://localhost/wrong_test',
  'postgres://localhost/shared',
  'postgres://localhost/sample_test?database=shared',
  'postgres://127.0.0.1:1/unavailable_test',
])('refuses a missing, invalid or unreachable test target before copying a database (case %#)', async (url) => {
  vi.stubEnv('TEST_DATABASE_URL', url);
  await expect(createTradeDatabase()).rejects.toThrow(
    new Error('Start the test Postgres and export TEST_DATABASE_URL from .env.example for a reachable *_test database with CREATEDB.'),
  );
});

// Catches a parallel suite seeing another account's test rows through a shared template.
it('keeps rows in simultaneous fixtures separate', async () => {
  const both = await Promise.allSettled([createTradeDatabase(), createTradeDatabase()]);
  try {
    const [first, second] = both.map((result) => {
      if (result.status === 'rejected') throw result.reason;
      return result.value;
    });
    expect(first!.database).not.toEqual(second!.database);
    await first!.sql`CREATE TABLE trade.fixture_probe (n int)`;
    await first!.sql`INSERT INTO trade.fixture_probe VALUES (1)`;
    expect(await second!.sql`SELECT to_regclass('trade.fixture_probe') AS probe`).toMatchObject([{ probe: null }]);
    expect(await first!.sql`SELECT n FROM trade.fixture_probe`).toMatchObject([{ n: 1 }]);
  } finally {
    await Promise.all(both.map((result) => result.status === 'fulfilled' && result.value.drop()));
  }
});
