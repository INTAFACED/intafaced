import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertTestDatabase, createTestDatabase, postgresAvailable, type TestDatabase } from '@intafaced/db';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { PostgresSupportStore } from './store.js';

const ADMIN_URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
const here = dirname(fileURLToPath(import.meta.url));
const migrationsDir = join(here, '..', 'drizzle');
const migration = (file: string) => readFileSync(join(migrationsDir, file), 'utf8');
const MIGRATIONS = readdirSync(migrationsDir)
  .filter((f) => f.endsWith('.sql'))
  .sort()
  .map(migration);

const USER = '11111111-1111-4111-8111-111111111111';
const OP_A = '33333333-3333-4333-8333-333333333333';

const available = await postgresAvailable(ADMIN_URL);
const db: TestDatabase | null = available ? await createTestDatabase({ service: 'support', url: ADMIN_URL, migrations: MIGRATIONS }) : null;
const sql = db?.sql ?? null;
if (sql) {
  await assertTestDatabase(sql, 'svc-support store.pg.test');
  await sql`CREATE TABLE public.seed_versions AS SELECT * FROM support.kb_article_versions`;
  await sql`CREATE TABLE public.seed_articles AS SELECT * FROM support.kb_articles`;
}

afterAll(async () => {
  await db?.drop();
}, 30_000);

describe.skipIf(!available)('PostgresSupportStore — durable desk', () => {
  beforeEach(async () => {
    await sql!.unsafe(
      'TRUNCATE TABLE support.comments, support.ticket_events, support.case_files, support.tickets RESTART IDENTITY CASCADE',
    );
  });

  describe('PostgresSupportStore — phishing reports (I-signin-sessions-27)', () => {
    const store = () => new PostgresSupportStore(sql!);
    const REPORT = {
      userId: USER,
      category: 'phishing' as const,
      subject: 'Fake sign-in email',
      body: 'Forwarded below',
      messageHeaders: 'Received: from mx.example.test\nFrom: "Support" <help@lookalike.example.test>',
    };

    beforeEach(async () => {
      await sql!.unsafe(
        'TRUNCATE TABLE support.comments, support.ticket_events, support.case_files, support.tickets RESTART IDENTITY CASCADE',
      );
      await sql!`DELETE FROM support.write_receipts WHERE procedure = 'support.create'`;
    });

    it('a key is per caller: another user with the same key gets their own ticket', async () => {
      const s = store();
      const mine = await s.createTicketOnce({ ...REPORT, clientRequestId: 'shared-key' });
      const theirs = await s.createTicketOnce({ ...REPORT, userId: OP_A, clientRequestId: 'shared-key' });
      expect(theirs.id).not.toBe(mine.id);
      expect(theirs.userId).toBe(OP_A);
    });
  });
});

describe.skipIf(!available)('audit trail and case file — enforced in Postgres', () => {
  const store = () => new PostgresSupportStore(sql!);

  beforeEach(async () => {
    await sql!.unsafe(
      'TRUNCATE TABLE support.comments, support.ticket_events, support.case_files, support.tickets RESTART IDENTITY CASCADE',
    );
  });

  const open = () => store().createTicket({ userId: USER, category: 'account', subject: 'S', body: 'B' });

  it('the trail cannot be UPDATEd', async () => {
    const t = await open();
    await expect(sql!`UPDATE support.ticket_events SET note = 'rewritten' WHERE ticket_id = ${t.id}`).rejects.toMatchObject({
      code: '23514',
    });
  });
});
