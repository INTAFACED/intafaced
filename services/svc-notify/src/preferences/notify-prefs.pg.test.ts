import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres, { type Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyMigrations, assertTestDatabase, postgresAvailable } from '@intafaced/db';
import type { ActionApproval, ActionApprovalConsumeInput } from '@intafaced/contracts';
import { PostgresNoticeStore } from '../notices/board.pg.js';
import { NoticeBoard, type NoticeApprovalConsumer } from '../notices/board.js';
import { MemoryCommandLog } from './account.js';

const URL = process.env.TEST_DATABASE_URL_NOTIFY ?? process.env.TEST_DATABASE_URL;
const here = dirname(fileURLToPath(import.meta.url));
const migrationsDir = join(here, '..', '..', 'drizzle');
const AUTHOR = 'n0t1f7be-3333-4333-8333-333333333333';
const APPROVER = 'n0t1f7be-4444-4444-8444-444444444444';

const available = URL ? await postgresAvailable(URL) : false;
const client: Sql | null = URL && available ? postgres(URL, { max: 2, onnotice: () => undefined }) : null;

async function assertNotifyPrefsDatabase(db: Sql): Promise<void> {
  const rows = await db<{ db: string }[]>`SELECT current_database() AS db`;
  if (rows[0]?.db === 'test') return;
  await assertTestDatabase(db, 'svc-notify notify-prefs.pg.test');
}

const REQUIRED_TABLES = ['notify.preference_commands', 'notify.notices', 'notify.notice_approval_uses'] as const;

async function prepare(db: Sql): Promise<void> {
  await assertNotifyPrefsDatabase(db);
  await applyMigrations(db, { schema: 'notify', dir: migrationsDir, log: () => undefined });
  await assertMigratedShape(db);
}

async function assertMigratedShape(db: Sql): Promise<void> {
  const missing: string[] = [];
  for (const name of REQUIRED_TABLES) {
    const rows = await db<{ rel: string | null }[]>`SELECT to_regclass(${name}) AS rel`;
    if (rows[0]?.rel == null) missing.push(name);
  }
  const accepted = await db<{ present: boolean }[]>`
    SELECT EXISTS (
      SELECT 1
      FROM pg_attribute
      WHERE attrelid = to_regclass('notify.deliveries')
        AND attname = 'accepted_at'
        AND NOT attisdropped
    ) AS present
  `;
  if (!accepted[0]?.present) missing.push('notify.deliveries.accepted_at');
  if (missing.length > 0) {
    throw new Error(`notify-prefs.pg.test: migrations did not leave a usable schema. Missing: ${missing.join(', ')}.`);
  }
}

async function cleanup(db: Sql): Promise<void> {
  await db`DELETE FROM notify.preference_commands WHERE user_id = ${AUTHOR}`;
  await db`ALTER TABLE notify.notices DISABLE TRIGGER notice_published_immutable`;
  try {
    await db`DELETE FROM notify.notice_approval_uses WHERE publisher_id = ${AUTHOR}`;
    await db`DELETE FROM notify.notices WHERE author_id = ${AUTHOR}`;
  } finally {
    await db`ALTER TABLE notify.notices ENABLE TRIGGER notice_published_immutable`;
  }
}

class OneApproval implements NoticeApprovalConsumer {
  async consume(input: ActionApprovalConsumeInput): Promise<ActionApproval> {
    return {
      approvalId: input.approvalId,
      actionType: 'notify.notice.publish',
      targetService: input.targetService,
      targetId: input.targetId,
      expectedVersion: input.expectedVersion,
      payloadHash: input.payloadHash,
      requesterId: AUTHOR,
      approverId: APPROVER,
      policyVersion: 'v1',
      createdAt: '2026-10-17T00:00:00.000Z',
      expiresAt: '2026-10-17T01:00:00.000Z',
      status: 'CONSUMED',
      operationId: input.operationId,
    };
  }
}

function db(): Sql {
  if (!client) throw new Error('TEST_DATABASE_URL_NOTIFY and TEST_DATABASE_URL are unset');
  return client;
}

beforeAll(async () => {
  if (!client) return;
  await prepare(client);
  await cleanup(client);
});

afterAll(async () => {
  if (!client) return;
  await cleanup(client).catch(() => undefined);
  await client.end({ timeout: 1 }).catch(() => undefined);
});

describe.skipIf(!URL || !available)('notify prefs on the shared test database', () => {
  it('refuses a published notice edit and keeps the id', async () => {
    const board = new NoticeBoard(
      new PostgresNoticeStore(db()),
      new OneApproval(),
      new MemoryCommandLog(),
      () => new Date('2026-10-17T12:00:00.000Z'),
    );
    const draft = await board.draft(AUTHOR, {
      kind: 'incident',
      title: 'Test incident',
      body: 'Test incident body',
      clientRequestId: 'pg-draft-1',
    });
    const published = await board.publish(AUTHOR, {
      id: draft.id,
      clientRequestId: 'pg-publish-1',
      approvalId: 'pg-approval-1',
      operationId: 'pg-op-1',
    });
    expect(published.id).toBe(draft.id);
    expect(published.status).toBe('published');
    const listed = await board.notices({ limit: 20 });
    expect(listed.some((row) => row.id === draft.id && row.status === 'draft')).toBe(false);
    expect(listed.find((row) => row.id === published.id)?.status).toBe('published');
    await expect(db()`UPDATE notify.notices SET title = 'Changed' WHERE id = ${published.id}`).rejects.toThrow(
      /notify\.notice_published_immutable/,
    );
    const again = await board.publish(AUTHOR, {
      id: draft.id,
      clientRequestId: 'pg-publish-1',
      approvalId: 'pg-approval-other',
      operationId: 'pg-op-other',
    });
    expect(again.id).toBe(published.id);
    expect(again.title).toBe('Test incident');
  });
});
