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

    // Catches: a notice that a page leaves out or shows twice, because a person's own and everybody's are cut one by one; types see only SQL text.
    it('goes through own notices and everybody’s in one order, also when many came at the same moment', async () => {
      const [mine, everybodys] = [`${SUBJECT}.paging`, `${SUBJECT}.paging-all`];
      try {
        await sql!`
          INSERT INTO notify.notifications (user_id, kind, title_key, body_key, source_subject, source_idempotency_key, created_at, read_at, inbox_hidden)
          SELECT ${ALICE}, 'bank.margin_call', 't', 'b', ${mine}, g::text, date_trunc('second', now()) - (g / 4) * interval '1 minute',
                 CASE WHEN g % 3 = 0 THEN now() END, g % 5 = 0
            FROM generate_series(1, 40) AS g`;
        await sql!`
          INSERT INTO notify.system_notices (kind, title_key, body_key, source_subject, source_idempotency_key, created_at)
          SELECT 'platform.notice', 't', 'b', ${everybodys}, g::text, date_trunc('second', now()) - (g / 3) * interval '1 minute'
            FROM generate_series(1, 30) AS g`;
        await sql!`
          INSERT INTO notify.system_notice_reads (notice_id, user_id)
          SELECT id, ${ALICE} FROM notify.system_notices WHERE source_subject = ${everybodys} AND source_idempotency_key::int % 4 = 0`;
        const all = await sql!<Array<{ id: string; unread: boolean }>>`
          SELECT id, read_at IS NULL AS unread FROM (
            SELECT id, created_at, read_at FROM notify.notifications WHERE user_id = ${ALICE} AND NOT inbox_hidden
            UNION ALL
            SELECT s.id, s.created_at, r.read_at FROM notify.system_notices s
              LEFT JOIN notify.system_notice_reads r ON r.notice_id = s.id AND r.user_id = ${ALICE}
          ) inbox ORDER BY created_at DESC, id DESC`;
        for (const unreadOnly of [false, true])
          for (const limit of [1, 7, 100]) {
            const seen: string[] = [];
            let cursor: string | null = null;
            do {
              const page = await store().list({ userId: ALICE, limit, unreadOnly, cursor });
              seen.push(...page.items.map((one) => one.id));
              cursor = page.nextCursor;
            } while (cursor);
            expect(seen).toEqual(all.filter((one) => !unreadOnly || one.unread).map((one) => one.id));
          }
        expect(await store().unreadCount(ALICE)).toBe(all.filter((one) => one.unread).length);
      } finally {
        await sql!`DELETE FROM notify.system_notices WHERE source_subject = ${everybodys}`;
      }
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

  describe('one order that fills in several messages', () => {
    const filled = (key: string, ids: string[], over: Partial<Parameters<PostgresNotifyStore['insert']>[0]> = {}) =>
      insert({
        sourceSubject: 'fills',
        sourceIdempotencyKey: `venue-fill:0xa1:${key}`,
        params: { order: 'one', fills: ids.map((id) => ({ id, at: Number(id) })) },
        ...over,
      });
    const shown = async (userId = ALICE) =>
      (await store().list({ userId, limit: 10, unreadOnly: false })).items.map(({ params }) =>
        (params.fills as { id: string }[]).map(({ id }) => id).join(),
      );

    // Catches: two messages of one order at the same moment that each miss the other's fills, and somebody else's order drawn into it.
    it('is one row with every fill once, also when its messages come at once and twice', async () => {
      await filled('b', ['7'], { userId: BOB });
      await Promise.all([filled('1', ['1', '2']), filled('2', ['2', '3']), filled('3', ['4'])]);
      expect((await filled('1', ['1', '2'])).inserted).toBe(false);
      expect(await shown()).toEqual(['1,2,3,4']);
      expect(await store().unreadCount(ALICE)).toBe(1);
      expect(await shown(BOB)).toEqual(['7']);
    });

    it('leaves with the account it is about, and nothing older or of another one does', async () => {
      await filled('1', ['1']);
      const since = new Date((await store().list({ userId: ALICE, limit: 1, unreadOnly: false })).items[0]!.createdAt.getTime() + 1);
      const gone = { userId: ALICE, owner: '0xa1', since, sourceSubjects: ['fills'] };
      expect(await store().hideGone(gone)).toBe(0);
      expect(await store().hideGone({ ...gone, since: new Date(0), owner: '0xb2' })).toBe(0);
      expect(await store().hideGone({ ...gone, since: new Date(0) })).toBe(1);
      expect(await shown()).toEqual([]);
    });
  });
});
