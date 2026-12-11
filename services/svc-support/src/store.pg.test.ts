import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertTestDatabase, createTestDatabase, postgresAvailable, type TestDatabase } from '@intafaced/db';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { PostgresSupportStore } from './store.js';

const ADMIN_URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
const here = dirname(fileURLToPath(import.meta.url));
const migrationsDir = join(here, '..', 'drizzle');
const migration = (file: string) => readFileSync(join(migrationsDir, file), 'utf8');
const MIGRATIONS = [
  '0000_support_init.sql',
  '0001_support_audit_and_case_file.sql',
  '0002_support_lifecycle_full.sql',
  '0003_kb_articles.sql',
  '0004_kb_article_versions.sql',
  '0005_support_audit_delete_refused.sql',
  '0009_support_ratings.sql',
  '0010_support_attachments.sql',
  '0011_kb_topic_and_feedback.sql',
  '0014_ticket_phishing_report.sql',
  '0022_kb_article_audience.sql',
  '0032_kb_library.sql',
  '20261029180000_internal_notes.sql',
  '20261030140327_kb_drafts_review.sql',
  '20261030184000_kb_publish_source_template_log.sql',
].map(migration);

const USER = '11111111-1111-4111-8111-111111111111';
const OP_A = '33333333-3333-4333-8333-333333333333';

const available = await postgresAvailable(ADMIN_URL);
const db: TestDatabase | null = available ? await createTestDatabase({ service: 'support', url: ADMIN_URL, migrations: MIGRATIONS }) : null;
const sql = db?.sql ?? null;
if (sql) await assertTestDatabase(sql, 'svc-support store.pg.test');

afterAll(async () => {
  await db?.drop();
}, 30_000);


describe.skipIf(!available)('audit trail and case file — enforced in Postgres', () => {
  const store = () => new PostgresSupportStore(sql!);

  beforeEach(async () => {
    await sql!.unsafe(
      'TRUNCATE TABLE support.comments, support.ticket_events, support.case_files, support.tickets RESTART IDENTITY CASCADE',
    );
  });

  const open = () => store().createTicket({ userId: USER, category: 'account', subject: 'S', body: 'B' });




  it('erasing the ticket does not erase its history', async () => {
    const t = await open();
    await expect(sql!`DELETE FROM support.tickets WHERE id = ${t.id}`).rejects.toMatchObject({ code: '23503' });
    expect(await store().listEvents(t.id)).toHaveLength(1);
    const left = await sql!`SELECT 1 FROM support.ticket_events WHERE ticket_id = ${t.id}`;
    expect(left).toHaveLength(1);
  });

  it('erasing a ticket does not erase its case file', async () => {
    const s = store();
    const t = await open();
    await s.putCaseFile({
      ticketId: t.id,
      escalatedBy: OP_A,
      reason: 'other',
      citations: [{ kind: 'kb_article', ref: 'kb-account-access', digest: 'a'.repeat(64), readAt: '2026-08-09T10:00:00.000Z' }],
      grounding: { status: 'unread', reason: 'plane_dark' },
      summary: 'Escalating.',
      createdAt: '2026-08-09T10:00:00.000Z',
    });
    await expect(sql!`DELETE FROM support.tickets WHERE id = ${t.id}`).rejects.toMatchObject({ code: '23503' });
    expect(await s.latestCaseFile(t.id)).not.toBeNull();
  });
















});

