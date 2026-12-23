import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import { applyMigrations, assertTestDatabase, postgresAvailable } from '@intafaced/db';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { PostgresNotifyStore } from './store.js';

const URL = process.env.TEST_DATABASE_URL_NOTIFY ?? 'postgres://svc_notify:svc_notify@localhost:5433/intafaced_test';
const here = dirname(fileURLToPath(import.meta.url));

const ALICE = '11111111-1111-4111-8111-111111111111';
const BOB = '22222222-2222-4222-8222-222222222222';
const SUBJECT = 'intafaced.bank.margin_call.created';

const available = await postgresAvailable(URL);
const sql = available ? postgres(URL, { max: 2, onnotice: () => undefined }) : null;

if (available && sql) {
  await assertTestDatabase(sql, 'svc-notify store.pg.test');
  await applyMigrations(sql, { schema: 'notify', dir: join(here, '..', 'drizzle'), log: () => undefined });
}

afterAll(async () => {
  await sql?.end({ timeout: 1 }).catch(() => undefined);
});

describe.skipIf(!available)('PostgresNotifyStore — the inbox, executed', () => {
  const store = () => new PostgresNotifyStore(sql!);

  const insert = (overrides: Partial<Parameters<PostgresNotifyStore['insert']>[0]> = {}) =>
    store().insert({
      userId: ALICE,
      kind: 'bank.margin_call',
      titleKey: 'notify.bank.margin_call.title',
      bodyKey: 'notify.bank.margin_call.body',
      severity: 'critical',
      sourceSubject: SUBJECT,
      sourceIdempotencyKey: 'loan-1:1',
      ...overrides,
    });

  beforeEach(async () => {
    await sql!`DELETE FROM notify.notifications WHERE user_id IN (${ALICE}, ${BOB})`;
  });

  describe('dedupe — a redelivered event is one inbox row', () => {
    it('findBySource and findById never cross users', async () => {
      const mine = await insert({ userId: ALICE });
      expect(await store().findById(BOB, mine.notification!.id)).toBeNull();
      expect(await store().findBySource(BOB, SUBJECT, 'loan-1:1')).toBeNull();
    });
  });

  describe('keyset paging — every row exactly once', () => {
    async function insertBurst(n: number): Promise<void> {
      await sql!`
        INSERT INTO notify.notifications (user_id, kind, title_key, body_key, severity, source_subject, source_idempotency_key)
        SELECT ${ALICE}, 'bank.margin_call', 'notify.bank.margin_call.title', 'notify.bank.margin_call.body',
               'critical', ${SUBJECT}, 'burst:' || g::text
          FROM generate_series(1, ${n}) AS g
      `;
    }

    it('a cursor belonging to another user yields nothing rather than their inbox', async () => {
      await insertBurst(3);
      const mine = await store().list({ userId: ALICE, limit: 1, unreadOnly: false });
      const theirs = await store().list({ userId: BOB, limit: 5, cursor: mine.items[0]!.id, unreadOnly: false });
      expect(theirs.items).toEqual([]);
      expect(theirs.nextCursor).toBeNull();
    });
  });

  describe('read state', () => {
    it('markRead cannot reach another user’s notification', async () => {
      const mine = await insert({ userId: ALICE });
      expect(await store().markRead(BOB, [mine.notification!.id])).toBe(0);
      expect(await store().unreadCount(ALICE)).toBe(1);
    });

    it('markAllRead clears the caller’s inbox and nobody else’s', async () => {
      await insert({ userId: ALICE, sourceIdempotencyKey: 'a1' });
      await insert({ userId: ALICE, sourceIdempotencyKey: 'a2' });
      await insert({ userId: BOB, sourceIdempotencyKey: 'b1' });

      expect(await store().markAllRead(ALICE)).toBe(2);
      expect(await store().unreadCount(ALICE)).toBe(0);
      expect(await store().unreadCount(BOB)).toBe(1);
    });
  });
});
