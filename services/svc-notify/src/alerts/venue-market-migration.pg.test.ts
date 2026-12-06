import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, postgresAvailable, resolveTestDatabaseUrl, rewriteSchemaSql, type TestDb } from '@intafaced/db';

/**
 * 20261201025955_notify_alert_venue_market: every existing alert reads as one of our own markets, a venue alert is
 * stored by kind, a kind outside the two is refused, and the reversal refuses while a venue alert exists (dropping the kind
 * would make its symbol read as our market id), then removes the column once none does. Up runs twice.
 */

const here = dirname(fileURLToPath(import.meta.url));
const read = (name: string) => readFileSync(join(here, '..', '..', 'drizzle', name), 'utf8');
const URL = resolveTestDatabaseUrl(undefined, 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test');
const UP = '20261201025955_notify_alert_venue_market.sql';
const DOWN = '20261201025955_notify_alert_venue_market.down.sql';
const PRIOR = ['0000_notify_init.sql', '0006_notify_price_alerts.sql', '0007_notify_alert_kinds.sql', '0008_notify_whale_kind.sql'];
const LEGACY = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const VENUE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
const CHECK_VIOLATION = '23514';

const available = await postgresAvailable(URL);

describe.skipIf(!available)('migration 20261201025955_notify_alert_venue_market', () => {
  let db: TestDb;
  const run = (file: string) => db.sql.unsafe(rewriteSchemaSql(read(file), 'notify', db.schema));
  const hasColumn = async () =>
    (
      await db.sql<{ n: number }[]>`
        SELECT count(*)::int AS n FROM information_schema.columns
        WHERE table_schema = ${db.schema} AND table_name = 'price_alerts' AND column_name = 'market_kind'
      `
    )[0]!.n === 1;

  beforeAll(async () => {
    db = await createTestDb({
      service: 'notify',
      url: URL,
      migrations: PRIOR.map((f) => (schema: string) => rewriteSchemaSql(read(f), 'notify', schema)),
    });
  }, 60_000);
  afterAll(async () => {
    await db?.drop();
  }, 30_000);

  it('up reads an existing row as ours, stores a venue row, refuses another kind, and runs twice', async () => {
    await db.sql`INSERT INTO price_alerts (id, user_id, market_id, direction, target_price) VALUES (${LEGACY}, 'u1', 'BTC-USD', 'above', '100')`;
    await run(UP);
    await run(UP);
    const [legacy] = await db.sql<{ market_kind: string }[]>`SELECT market_kind FROM price_alerts WHERE id = ${LEGACY}`;
    expect(legacy?.market_kind).toBe('ours');
    await db.sql`
      INSERT INTO price_alerts (id, user_id, market_id, direction, target_price, market_kind)
      VALUES (${VENUE}, 'u1', 'BTC-PERP', 'above', '100', 'venue')
    `;
    await expect(db.sql`UPDATE price_alerts SET market_kind = 'other' WHERE id = ${LEGACY}`).rejects.toMatchObject({
      code: CHECK_VIOLATION,
    });
  });

  it('down refuses while a venue alert exists, then drops the column and keeps our alerts', async () => {
    await expect(run(DOWN)).rejects.toThrow(/alerts on venue markets/);
    expect(await hasColumn()).toBe(true);
    await db.sql`DELETE FROM price_alerts WHERE id = ${VENUE}`;
    await run(DOWN);
    expect(await hasColumn()).toBe(false);
    expect((await db.sql`SELECT id FROM price_alerts WHERE id = ${LEGACY}`).length).toBe(1);
    // Down twice is a no-op, and up again restores the default.
    await run(DOWN);
    await run(UP);
    const [legacy] = await db.sql<{ market_kind: string }[]>`SELECT market_kind FROM price_alerts WHERE id = ${LEGACY}`;
    expect(legacy?.market_kind).toBe('ours');
  });
});
