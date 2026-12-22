import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, rewriteSchemaSql, type TestDb, resolveTestDatabaseUrl } from '@intafaced/db';

const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', 'drizzle');
const read = (name: string) => readFileSync(join(drizzleDir, name), 'utf8');

const URL = resolveTestDatabaseUrl(undefined, 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test');
const CHECK_VIOLATION = '23514';

const NOTIFICATION = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const DELIVERED = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';
const PENDING = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2';
const FAILED = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3';
const STAMP = new Date('2024-06-15T12:30:00.000Z');
const ATTEMPTED = new Date('2024-06-15T12:00:00.000Z');

const migrations = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql'))
  .sort()
  .map((f) => (schema: string) => rewriteSchemaSql(read(f), 'notify', schema));

describe("a delivery's accepted_at", () => {
  let db: TestDb;

  beforeAll(async () => {
    db = await createTestDb({ service: 'notify', url: URL, migrations });
  }, 60_000);

  afterAll(async () => {
    await db?.drop();
  }, 30_000);

  it('is set exactly when the status is accepted', async () => {
    await db.sql`
      INSERT INTO notifications (
        id, user_id, kind, title_key, body_key, severity, source_subject, source_idempotency_key
      ) VALUES (
        ${NOTIFICATION}, 'user-1', 'bank.margin_call',
        'notify.bank.margin_call.title', 'notify.bank.margin_call.body', 'critical',
        'intafaced.bank.margin_call.created', 'loan-1:1'
      )
    `;
    await db.sql`
      INSERT INTO deliveries (id, notification_id, channel, status, attempts, attempted_at, accepted_at)
      VALUES
        (${DELIVERED}, ${NOTIFICATION}, 'email', 'accepted', 1, ${ATTEMPTED}, ${STAMP}),
        (${PENDING}, ${NOTIFICATION}, 'push', 'pending', 0, NULL, NULL),
        (${FAILED}, ${NOTIFICATION}, 'sms', 'failed', 2, ${ATTEMPTED}, NULL)
    `;

    await expect(db.sql`UPDATE deliveries SET accepted_at = NULL WHERE id = ${DELIVERED}`).rejects.toMatchObject({
      code: CHECK_VIOLATION,
    });
    await expect(db.sql`UPDATE deliveries SET status = 'failed' WHERE id = ${DELIVERED}`).rejects.toMatchObject({
      code: CHECK_VIOLATION,
    });
    await expect(db.sql`UPDATE deliveries SET accepted_at = ${STAMP} WHERE id = ${PENDING}`).rejects.toMatchObject({
      code: CHECK_VIOLATION,
    });
    await expect(db.sql`UPDATE deliveries SET status = 'accepted' WHERE id = ${PENDING}`).rejects.toMatchObject({
      code: CHECK_VIOLATION,
    });
    await expect(db.sql`UPDATE deliveries SET status = 'delivered' WHERE id = ${FAILED}`).rejects.toMatchObject({
      code: CHECK_VIOLATION,
    });

    await db.sql`
      UPDATE deliveries SET status = 'accepted', accepted_at = ${STAMP} WHERE id = ${PENDING}
    `;
    const [moved] = await db.sql<{ status: string; accepted_at: Date | null }[]>`
      SELECT status, accepted_at FROM deliveries WHERE id = ${PENDING}
    `;
    expect(moved?.status).toBe('accepted');
    expect(moved?.accepted_at?.toISOString()).toBe(STAMP.toISOString());
  });
});
