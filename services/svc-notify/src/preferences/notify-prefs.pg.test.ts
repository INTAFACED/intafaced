import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres, { type Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyMigrations, assertTestDatabase, postgresAvailable } from '@intafaced/db';
import type { ActionApproval, ActionApprovalConsumeInput } from '@intafaced/contracts';
import { PostgresDeliveryStore, PostgresTargetStore } from '../channel-store.js';
import { type NotificationChannel, type OutboundMessage } from '../channels/channel.js';
import { InAppChannel, UnconfiguredChannel } from '../channels/gateway.js';
import { ChannelRegistry } from '../channels/registry.js';
import { NotificationDispatcher } from '../dispatch.js';
import { NotifyService } from '../notify-service.js';
import { PostgresNoticeStore } from '../notices/board.pg.js';
import { NoticeBoard, type NoticeApprovalConsumer } from '../notices/board.js';
import { PostgresNotifyStore } from '../store.js';
import { MemoryCommandLog } from './account.js';
import { encodeRecentCursor } from './recent.js';

const URL = process.env.TEST_DATABASE_URL_NOTIFY ?? process.env.TEST_DATABASE_URL;
const here = dirname(fileURLToPath(import.meta.url));
const migrationsDir = join(here, '..', '..', 'drizzle');
const USER = 'n0t1f7be-1111-4111-8111-111111111111';
const OTHER = 'n0t1f7be-2222-4222-8222-222222222222';
const AUTHOR = 'n0t1f7be-3333-4333-8333-333333333333';
const APPROVER = 'n0t1f7be-4444-4444-8444-444444444444';
const PAGE_USER = 'n0t1f7be-5555-4555-8555-555555555555';
const RELEASE_USER = 'n0t1f7be-6666-4666-8666-666666666666';
const PAGE_OTHER = 'n0t1f7be-7777-4777-8777-777777777777';

const available = URL ? await postgresAvailable(URL) : false;
const client: Sql | null = URL && available ? postgres(URL, { max: 2, onnotice: () => undefined }) : null;

async function assertNotifyPrefsDatabase(db: Sql): Promise<void> {
  const rows = await db<{ db: string }[]>`SELECT current_database() AS db`;
  if (rows[0]?.db === 'test') return;
  await assertTestDatabase(db, 'svc-notify notify-prefs.pg.test');
}

const REQUIRED_TABLES = [
  'notify.topic_prefs',
  'notify.digest_prefs',
  'notify.digest_holds',
  'notify.digest_summaries',
  'notify.preference_commands',
  'notify.notices',
  'notify.notice_approval_uses',
] as const;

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
  await db`DELETE FROM notify.digest_holds WHERE user_id IN (${USER}, ${OTHER}, ${PAGE_USER}, ${PAGE_OTHER}, ${RELEASE_USER})`;
  await db`DELETE FROM notify.digest_summaries WHERE user_id IN (${USER}, ${OTHER}, ${PAGE_USER}, ${PAGE_OTHER}, ${RELEASE_USER})`;
  await db`DELETE FROM notify.deliveries WHERE notification_id IN (
    SELECT id FROM notify.notifications WHERE user_id IN (${USER}, ${OTHER}, ${PAGE_USER}, ${PAGE_OTHER}, ${RELEASE_USER})
  )`;
  await db`DELETE FROM notify.notifications WHERE user_id IN (${USER}, ${OTHER}, ${PAGE_USER}, ${PAGE_OTHER}, ${RELEASE_USER})`;
  await db`DELETE FROM notify.channel_targets WHERE user_id IN (${USER}, ${OTHER}, ${PAGE_USER}, ${PAGE_OTHER}, ${RELEASE_USER})`;
  await db`DELETE FROM notify.topic_prefs WHERE user_id IN (${USER}, ${OTHER}, ${PAGE_USER}, ${PAGE_OTHER}, ${RELEASE_USER})`;
  await db`DELETE FROM notify.digest_prefs WHERE user_id IN (${USER}, ${OTHER}, ${PAGE_USER}, ${PAGE_OTHER}, ${RELEASE_USER})`;
  await db`DELETE FROM notify.preference_commands WHERE user_id IN (${USER}, ${OTHER}, ${AUTHOR}, ${PAGE_USER}, ${PAGE_OTHER}, ${RELEASE_USER})`;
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

class ReadyEmail implements NotificationChannel {
  readonly channel = 'email' as const;
  readonly unavailableReason = null;
  async deliver(_message: OutboundMessage) {
    return { reference: 'pg-email' };
  }
}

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

  it('returns each same-millisecond delivery once, newest first', async () => {
    const store = new PostgresNotifyStore(db());
    const deliveries = new PostgresDeliveryStore(db());
    const channels = new ChannelRegistry([
      new InAppChannel(),
      new ReadyEmail(),
      new UnconfiguredChannel('push', ['NOTIFY_PUSH_GATEWAY_URL', 'NOTIFY_PUSH_GATEWAY_TOKEN']),
      new UnconfiguredChannel('sms', ['NOTIFY_SMS_GATEWAY_URL', 'NOTIFY_SMS_GATEWAY_TOKEN']),
    ]);
    const notify = new NotifyService(
      store,
      { fanoutEnabled: false },
      {
        targets: new PostgresTargetStore(db()),
        deliveries,
        channels,
        dispatcher: new NotificationDispatcher(channels, new PostgresTargetStore(db()), deliveries, {
          maxAttempts: 3,
          outOfAppEnabled: true,
        }),
      },
    );
    const stamps = [
      ['2026-06-01T00:00:00.000100Z', 'pg-us-oldest'],
      ['2026-06-01T00:00:00.000500Z', 'pg-us-middle'],
      ['2026-06-01T00:00:00.000900Z', 'pg-us-newest'],
    ] as const;
    const ids: Record<(typeof stamps)[number][1], string> = {
      'pg-us-oldest': '',
      'pg-us-middle': '',
      'pg-us-newest': '',
    };
    for (const [stamp, key] of stamps) {
      const inserted = await store.insert({
        userId: PAGE_USER,
        kind: 'trade.fill',
        titleKey: 'notify.trade.fill.title',
        bodyKey: 'notify.trade.fill.body',
        severity: 'info',
        sourceSubject: 'intafaced.trade.fill.settled',
        sourceIdempotencyKey: key,
      });
      const id = inserted.notification!.id;
      ids[key] = id;
      const claim = await deliveries.claim(id, 'email', 3);
      if (!claim.claimed) throw new Error('claim failed');
      await deliveries.settle({ id: claim.id, attempt: claim.attempt, status: 'accepted', refusalCode: null, attempted: true });
      await db()`UPDATE notify.deliveries SET created_at = ${stamp}::text::timestamptz WHERE notification_id = ${id}`;
    }
    const foreign = await store.insert({
      userId: PAGE_OTHER,
      kind: 'trade.fill',
      titleKey: 'notify.trade.fill.title',
      bodyKey: 'notify.trade.fill.body',
      severity: 'info',
      sourceSubject: 'intafaced.trade.fill.settled',
      sourceIdempotencyKey: 'pg-us-foreign',
    });
    const foreignClaim = await deliveries.claim(foreign.notification!.id, 'email', 3);
    if (!foreignClaim.claimed) throw new Error('claim failed');
    await deliveries.settle({
      id: foreignClaim.id,
      attempt: foreignClaim.attempt,
      status: 'accepted',
      refusalCode: null,
      attempted: true,
    });
    await db()`UPDATE notify.deliveries SET created_at = ${'2026-06-01T00:00:00.000700Z'}::text::timestamptz WHERE notification_id = ${foreign.notification!.id}`;

    const seen: string[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 3; page += 1) {
      const result = await notify.recentDeliveries(PAGE_USER, 1, cursor);
      expect(result.rows).toHaveLength(1);
      seen.push(result.rows[0]!.notificationId);
      cursor = result.nextCursor;
      if (page < 2) expect(cursor).toEqual(expect.any(String));
      else expect(cursor).toBeNull();
    }
    expect(seen).toEqual([ids['pg-us-newest'], ids['pg-us-middle'], ids['pg-us-oldest']]);
    expect(new Set(seen).size).toBe(3);
    expect(seen).not.toContain(foreign.notification!.id);

    const foreignRows = await deliveries.listOwnedRecent({ userId: PAGE_OTHER, limit: 5, beforeId: null });
    await expect(notify.recentDeliveries(PAGE_USER, 1, encodeRecentCursor(foreignRows[0]!))).rejects.toMatchObject({
      code: 'notify.recent_deliveries_cursor_invalid',
    });
  });
});
