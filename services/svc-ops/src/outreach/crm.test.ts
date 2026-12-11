import { randomUUID } from 'node:crypto';
import { beforeAll, afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { migrateOutreach } from '../db/migrate.js';
import { OutreachCrm } from './crm.js';

const founders: [string, string] = [randomUUID(), randomUUID()];
const config = {
  founders,
  initialOwnerUserId: founders[0],
  continuationTtlSeconds: 3600,
  timeZone: 'Asia/Makassar',
  businessWeekdays: [1, 2, 3, 4, 5],
  reviewHour: 9,
  reviewMinute: 15,
};
const enabled = Boolean(process.env.TEST_DATABASE_URL);
describe.runIf(enabled)('durable outreach PostgreSQL boundary', () => {
  let db: TestDatabase;
  let crm: OutreachCrm;
  let now: Date;
  beforeAll(async () => {
    db = await createTestDatabase({ service: 'ops' });
    await migrateOutreach(db.sql);
  });
  beforeEach(async () => {
    await db.sql`TRUNCATE ops.crm_contacts,ops.crm_organisations,ops.crm_rate_windows CASCADE`;
    now = new Date('2026-10-09T14:00:00Z');
    crm = new OutreachCrm(db.sql, config, () => now);
  });
  afterAll(async () => {
    await db.drop();
  });
  it('up/down/up migration restores empty valid tables and runner deduplicates safely', async () => {
    await migrateOutreach(db.sql, 'down');
    await Promise.all([migrateOutreach(db.sql), migrateOutreach(db.sql)]);
    expect(await db.sql`SELECT id FROM ops.crm_contacts`).toHaveLength(0);
  });
});
