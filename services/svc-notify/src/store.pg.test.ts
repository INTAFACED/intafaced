import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres, { type Sql } from 'postgres';
import { applyMigrations, assertTestDatabase, postgresAvailable } from '@intafaced/db';
import { afterAll, beforeEach, describe, expect, it, beforeAll } from 'vitest';
import { heardSince } from './heard.js';
import { wayGone } from './ways-gone.js';
import { randomUUID, createHash } from 'node:crypto';
import type { ActionApproval, ActionApprovalConsumeInput } from '@intafaced/contracts';
import { PostgresNotifyStore } from './store.js';
import { PostgresTargetStore } from './channel-store.js';
import { PostgresTargetRateLimiter } from './target-rate-limit.js';
import { PostgresTelegramStore } from './telegram/store.js';
import { PostgresNoticeStore } from './notices/board.pg.js';
import { NoticeBoard, type NoticeApprovalConsumer } from './notices/board.js';
import { MemoryCommandLog } from './preferences/account.js';

const URL = process.env.TEST_DATABASE_URL_NOTIFY ?? 'postgres://svc_notify:svc_notify@localhost:5433/intafaced_test';
const here = dirname(fileURLToPath(import.meta.url));

const ALICE = '11111111-1111-4111-8111-111111111111';
const BOB = '22222222-2222-4222-8222-222222222222';
const SUBJECT = 'intafaced.bank.margin_call.created';

const available = await postgresAvailable(URL);
const sql = available ? postgres(URL, { infer: true, max: 2, onnotice: () => undefined }) : null;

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
      // and they are written down once, not again in every message before it
      expect(await sql!`SELECT id FROM notify.notifications WHERE user_id = ${ALICE} AND inbox_hidden AND params ? 'fills'`).toHaveLength(
        0,
      );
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

describe.skipIf(!available)('PostgresTargetStore — verified and unverified are different questions', () => {
  const USER = '33333333-3333-4333-8333-333333333333';
  const OTHER_USER = '44444444-4444-4444-8444-444444444444';
  const store = () => new PostgresTargetStore(sql!);

  beforeEach(async () => {
    await sql!`DELETE FROM notify.channel_targets WHERE user_id IN (${USER}, ${OTHER_USER})`;
    await sql!`DELETE FROM notify.push_devices WHERE user_id IN (${USER}, ${OTHER_USER})`;
  });

  it('an unconfirmed address is absent from verified() and named by unverifiedChannels()', async () => {
    const s = store();
    await s.upsert({
      userId: USER,
      channel: 'sms',
      address: '+447700900000',
      locale: 'en',
      verifyTokenHash: 'y'.repeat(64),
      verifyExpiresAt: new Date('2099-01-01T00:00:00.000Z'),
    });

    expect(await s.verified(USER)).toEqual([]);
    expect(await s.unverifiedChannels(USER)).toEqual(['sms']);
  });

  it('confirming moves it across, and it is named by neither question twice', async () => {
    const s = store();
    await s.upsert({
      userId: USER,
      channel: 'email',
      address: 'someone@example.com',
      locale: 'en',
      verifyTokenHash: 'z'.repeat(64),
      verifyExpiresAt: new Date('2099-01-01T00:00:00.000Z'),
    });
    expect(await s.markVerified(USER, 'email', 'z'.repeat(64), new Date('2026-06-01T00:00:00.000Z'))).toBe(true);

    expect((await s.verified(USER)).map((t) => t.channel)).toEqual(['email']);
    expect(await s.unverifiedChannels(USER)).toEqual([]);
  });

  it('confirming a push device for another user removes the prior user target for the same endpoint', async () => {
    const s = store();
    const endpoint = 'https://fcm.googleapis.com/fcm/send/shared-device-1';
    const subA = JSON.stringify({ endpoint, keys: { p256dh: 'AAAAAAAAAAAAAAAAAAAA', auth: 'BBBBBBBBBBBBBBBB' } });
    const subB = JSON.stringify({ keys: { auth: 'CCCCCCCCCCCCCCCC', p256dh: 'DDDDDDDDDDDDDDDDDDDD' }, endpoint });
    const now = new Date('2026-06-01T00:00:00.000Z');
    const exp = new Date('2099-01-01T00:00:00.000Z');

    await s.upsert({ userId: USER, channel: 'push', address: subA, locale: 'en', verifyTokenHash: 'a'.repeat(64), verifyExpiresAt: exp });
    expect(await s.markVerified(USER, 'push', 'a'.repeat(64), now)).toBe(true);
    expect((await s.verified(USER)).map((t) => t.channel)).toEqual(['push']);

    await s.upsert({
      userId: OTHER_USER,
      channel: 'push',
      address: subB,
      locale: 'en',
      verifyTokenHash: 'b'.repeat(64),
      verifyExpiresAt: exp,
    });
    expect(await s.markVerified(OTHER_USER, 'push', 'b'.repeat(64), now)).toBe(true);

    expect(await s.verified(USER)).toEqual([]);
    expect((await s.verified(OTHER_USER)).map((t) => t.channel)).toEqual(['push']);
  });

  // Catches: the phone that goes silent because the laptop said yes after it.
  it('keeps every device that said yes, ends one alone, and lets the newest push the eleventh out', async () => {
    const s = store();
    const at = (n: number) => `https://fcm.googleapis.com/fcm/send/many-${n}`;
    const sub = (n: number) => JSON.stringify({ endpoint: at(n), keys: { p256dh: 'a'.repeat(20), auth: 'b'.repeat(16) } });
    const ask = (n: number) =>
      s.upsert({
        userId: USER,
        channel: 'push',
        address: sub(n),
        locale: 'en',
        signIn: 'here',
        verifyTokenHash: String(n).padStart(64, 'f'),
        verifyExpiresAt: new Date('2099-01-01T00:00:00.000Z'),
      });
    const yes = (n: number) => s.markVerified(USER, 'push', String(n).padStart(64, 'f'), new Date(Date.UTC(2026, 5, n)));
    const hears = async () => (await s.verified(USER)).map((t) => t.address);
    await ask(1);
    expect(await yes(1)).toBe(true);
    await ask(2);
    // Asked and without an answer yet: the first one still hears, and nobody is told that nothing reaches them.
    expect(await hears()).toEqual([sub(1)]);
    expect(await s.unverifiedChannels(USER)).toEqual([]);
    expect(await s.list(USER)).toMatchObject([{ address: sub(2), verifiedAt: null, devices: [at(1)] }]);
    expect(await yes(2)).toBe(true);
    expect(await hears()).toEqual([sub(2), sub(1)]);
    // Asked once more, the first one is still a device that said yes.
    expect((await ask(1)).verifiedAt).not.toBeNull();

    expect(await s.remove(OTHER_USER, 'push', at(2))).toBe(false);
    expect(await s.remove(USER, 'push', at(2))).toBe(true);
    expect(await s.list(USER)).toMatchObject([{ address: sub(1), devices: [at(1)] }]);

    for (let n = 2; n <= 11; n++) {
      await ask(n);
      await yes(n);
    }
    expect(await hears()).toHaveLength(10);
    expect(await hears()).not.toContain(sub(1));
    expect(await s.remove(USER, 'push')).toBe(true);
    expect(await s.list(USER)).toEqual([]);
  });

  // Catches: an ended sign-in whose device stays, or one that takes the device the person is on with it.
  it('keeps the sign-in a device hears for, and ends the devices of one sign-in alone', async () => {
    const s = store();
    const at = (name: string) => `https://fcm.googleapis.com/fcm/send/in-${name}`;
    const sub = (name: string) => JSON.stringify({ endpoint: at(name), keys: { p256dh: 'a'.repeat(20), auth: 'b'.repeat(16) } });
    const yes = async (userId: string, name: string, signIn: string | null) => {
      const verifyTokenHash = 'c'.repeat(64);
      const verifyExpiresAt = new Date('2099-01-01T00:00:00.000Z');
      await s.upsert({ userId, channel: 'push', address: sub(name), locale: 'en', verifyTokenHash, verifyExpiresAt, signIn });
      await s.markVerified(userId, 'push', verifyTokenHash, new Date());
    };
    const hears = async (userId: string) =>
      Object.fromEntries((await s.verified(userId)).map((t) => [JSON.parse(t.address).endpoint, t.signIn]));
    await yes(USER, 'laptop', 'one');
    await yes(USER, 'phone', 'two');
    await yes(USER, 'old', null);
    await yes(OTHER_USER, 'theirs', 'two');
    expect(await hears(USER)).toEqual({ [at('laptop')]: 'one', [at('phone')]: 'two', [at('old')]: null });

    await s.endSignIns(USER, ['two']);
    expect(await hears(USER)).toEqual({ [at('laptop')]: 'one', [at('old')]: null });
    expect(await hears(OTHER_USER)).toEqual({ [at('theirs')]: 'two' });

    expect(await s.keepDevice(USER, at('theirs'), 'one')).toBe(false);
    expect(await s.keepDevice(USER, at('old'), 'three')).toBe(true);
    await s.endSignIns(USER, ['one', 'three']);
    expect(await s.list(USER)).toEqual([]);
  });

  // Catches: a doubt that reaches another person's address, or one confirmed since.
  it('doubts an address confirmed before the account was taken back, and no other', async () => {
    const s = store();
    const yes = async (userId: string, at: string) => {
      const verifyTokenHash = 'd'.repeat(64);
      const verifyExpiresAt = new Date('2099-01-01T00:00:00.000Z');
      await s.upsert({ userId, channel: 'email', address: 'a@example.com', locale: 'en', verifyTokenHash, verifyExpiresAt });
      await s.markVerified(userId, 'email', verifyTokenHash, new Date(at));
    };
    await yes(USER, '2026-10-01T00:00:00.000Z');
    await yes(OTHER_USER, '2026-10-01T00:00:00.000Z');
    await s.doubt(USER, new Date('2026-10-01T00:00:00.000Z'));
    expect(await s.verified(USER)).toHaveLength(1);
    await s.doubt(USER, new Date('2026-10-02T00:00:00.000Z'));
    expect(await s.verified(USER)).toEqual([]);
    expect(await s.unverifiedChannels(USER)).toEqual(['email']);
    expect(await s.verified(OTHER_USER)).toHaveLength(1);
  });

  it('removeIfAddress deletes only when the stored address still matches', async () => {
    const s = store();
    const oldSub = JSON.stringify({
      endpoint: 'https://fcm.googleapis.com/fcm/send/dead',
      keys: { p256dh: 'a'.repeat(20), auth: 'b'.repeat(16) },
    });
    const newSub = JSON.stringify({
      endpoint: 'https://fcm.googleapis.com/fcm/send/live',
      keys: { p256dh: 'c'.repeat(20), auth: 'd'.repeat(16) },
    });
    const exp = new Date('2099-01-01T00:00:00.000Z');

    await s.upsert({ userId: USER, channel: 'push', address: newSub, locale: 'en', verifyTokenHash: 'e'.repeat(64), verifyExpiresAt: exp });
    expect(await s.removeIfAddress(USER, 'push', oldSub)).toBe(false);
    expect(await s.list(USER)).toHaveLength(1);

    expect(await s.removeIfAddress(USER, 'push', newSub)).toBe(true);
    expect(await s.list(USER)).toHaveLength(0);
  });
});

// Catches: whoever takes every other device and address away just before they loosen a limit, with nobody who remembers that there were any.
describe.skipIf(!available)('whether a way of somebody went', () => {
  const sql = postgres(URL, { max: 3, onnotice: () => {} });
  const targets = new PostgresTargetStore(sql);
  afterAll(() => sql.end());
  const MINUTE = 60_000;
  const [live, ended] = [randomUUID(), randomUUID()];
  const gone = (
    userId: string,
    from = -MINUTE,
    to = MINUTE,
    signIns: () => Promise<Set<string> | 'unknown'> = async () => new Set([live]),
  ) => wayGone({ sql, targets, liveSignIns: signIns }, userId, new Date(Date.now() + from), new Date(Date.now() + to));
  const add = async (userId: string, channel: 'push' | 'email', address: string, signIn: string | null = null) => {
    const verifyTokenHash = randomUUID();
    await targets.upsert({
      userId,
      channel,
      address,
      locale: 'en',
      verifyTokenHash,
      verifyExpiresAt: new Date(Date.now() + MINUTE),
      signIn,
    });
    return () => targets.markVerified(userId, channel, verifyTokenHash, new Date());
  };
  const device = () =>
    JSON.stringify({ endpoint: `https://fcm.googleapis.com/fcm/send/${randomUUID()}`, keys: { p256dh: 'p', auth: 'a' } });

  it('remembers one that was removed, replaced or signed out, for its owner alone and only when it was', async () => {
    const [removed, replaced, out, other] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    await (
      await add(removed, 'push', device(), live)
    )();
    await (
      await add(replaced, 'email', `${replaced}@example.com`)
    )();
    await (
      await add(out, 'push', device(), ended)
    )();
    await (
      await add(other, 'push', device(), live)
    )();
    expect([await gone(removed), await gone(replaced), await gone(other)]).toEqual([false, false, false]);
    await targets.remove(removed, 'push');
    // The new address isn't confirmed yet, and the old one hears nothing any more.
    await add(replaced, 'email', `new-${replaced}@example.com`);
    expect([await gone(removed), await gone(replaced), await gone(out), await gone(other)]).toEqual([true, true, true, false]);
    expect(await gone(removed, -3 * MINUTE, -2 * MINUTE)).toBe(false);
  });
  // Catches: a chat that takes no messages any more and still counts as one that does.
  it('counts a chat as gone from when it stops taking messages, once, and not when it comes back', async () => {
    const [me, chatId] = [randomUUID(), randomUUID()];
    const chats = new PostgresTelegramStore(sql);
    const code = createHash('sha256').update(me).digest('hex');
    await chats.putCode(me, code, new Date(Date.now() + MINUTE));
    await chats.redeemCode(code, { chatId, handle: null }, new Date());
    expect(await gone(me)).toBe(false);
    await chats.setLost(chatId, new Date());
    expect(await gone(me)).toBe(true);
    await sql`DELETE FROM notify.ways_gone WHERE user_id = ${me}`;
    await chats.setLost(chatId, new Date());
    await chats.setLost(chatId, null);
    expect(await gone(me)).toBe(false);
  });
  it('says nothing where it can’t be known who is still signed in, and forgets one that was never confirmed', async () => {
    const [me, never] = [randomUUID(), randomUUID()];
    await (
      await add(me, 'push', device(), live)
    )();
    await expect(gone(me, -MINUTE, MINUTE, async () => 'unknown')).rejects.toThrow();
    await add(never, 'email', `${never}@example.com`);
    await targets.remove(never, 'email');
    expect(await gone(never)).toBe(false);
  });
});

// Catches: a day to stop something that began while nobody could be told of it.
describe.skipIf(!available)('since when somebody could hear of a notice', () => {
  const sql = postgres(URL, { max: 3, onnotice: () => {} });
  const targets = new PostgresTargetStore(sql);
  afterAll(() => sql.end());
  const [live, notice] = [randomUUID(), 'limit:one'];
  const [created, sent] = [new Date('2027-01-01T10:00:00.000Z'), new Date('2027-01-01T10:00:07.000Z')];
  const heard = (userId: string, signIns: () => Promise<Set<string> | 'unknown'> = async () => new Set([live]), chats = true) =>
    heardSince({ sql, targets, liveSignIns: signIns, chats: () => chats }, userId, notice);
  const told = async (userId: string) => {
    const [row] = await sql<{ id: string }[]>`
      INSERT INTO notify.notifications (user_id, kind, title_key, body_key, source_subject, source_idempotency_key, created_at)
      VALUES (${userId}, 'money.guard.higher_limit', 't', 'b', ${`test.${userId}`}, ${notice}, ${created}) RETURNING id`;
    return row!.id;
  };
  const mail = (userId: string, verified = new Date('2026-12-01T00:00:00Z')) => sql`
    INSERT INTO notify.channel_targets (user_id, channel, address, locale, verified_at) VALUES (${userId}, 'email', ${`${userId}@example.com`}, 'en', ${verified})`;
  const went = (id: string, status: string, code: string | null = null) => sql`
    INSERT INTO notify.deliveries (notification_id, channel, status, refusal_code, attempts, attempted_at, accepted_at)
    VALUES (${id}, 'email', ${status}, ${code}, 1, ${sent}, ${status === 'accepted' ? sent : null})`;
  const chat = (userId: string) =>
    sql`INSERT INTO notify.telegram_links (user_id, chat_id, linked_at) VALUES (${userId}, ${randomUUID()}, ${new Date('2026-12-01T00:00:00Z')})`;

  it('is when it reached a device, an address or a chat, and not yet while it reached none of them', async () => {
    const [mailed, trying, lost, chatted, waits, nothing] = Array.from({ length: 6 }, () => randomUUID()) as [
      string,
      string,
      string,
      string,
      string,
      string,
    ];
    await Promise.all([mail(mailed), mail(trying), mail(lost), chat(chatted), chat(waits)]);
    await went(await told(mailed), 'accepted');
    await went(await told(trying), 'failed');
    await went(await told(lost), 'abandoned', 'channel.attempts_exhausted');
    const id = await told(chatted);
    await sql`INSERT INTO notify.telegram_alerts (user_id, alert_key, text, created_at, sent_at) VALUES (${chatted}, ${`rang:${id}`}, 'x', ${created}, ${sent})`;
    await told(waits);
    expect(await Promise.all([mailed, trying, lost, chatted, waits, nothing].map((one) => heard(one)))).toEqual([
      sent,
      null,
      null,
      sent,
      null,
      null,
    ]);
    // The same notice is nobody else's.
    expect(await heard(randomUUID())).toBeNull();
  });
  it('is when it stood in the app, where nothing else of theirs can hear or we can send nothing there', async () => {
    const [app, off, later, noBot] = Array.from({ length: 4 }, () => randomUUID()) as [string, string, string, string];
    await Promise.all([mail(off), mail(later, new Date('2027-01-01T11:00:00Z')), chat(noBot)]);
    await Promise.all([told(app), told(later), told(noBot)]);
    await went(await told(off), 'refused', 'channel.not_configured');
    expect(await Promise.all([heard(app), heard(off), heard(later), heard(noBot, undefined, false)])).toEqual([
      created,
      created,
      created,
      created,
    ]);
  });
  it('says nothing where it can’t be known who is still signed in, and a device that was signed out is none', async () => {
    const me = randomUUID();
    await sql`INSERT INTO notify.push_devices (user_id, device, address, locale, confirmed_at, sign_in)
      VALUES (${me}, ${randomUUID()}, ${JSON.stringify({ endpoint: 'https://fcm.googleapis.com/fcm/send/x', keys: { p256dh: 'p', auth: 'a' } })}, 'en', ${new Date('2026-12-01T00:00:00Z')}, ${live})`;
    await told(me);
    expect(await heard(me)).toBeNull();
    await expect(heard(me, async () => 'unknown')).rejects.toThrow();
    expect(await heard(me, async () => new Set())).toEqual(created);
  });
});

describe.skipIf(!available)('telegram store on the shared test database', () => {
  const client = available ? postgres(URL, { infer: true, max: 6, onnotice: () => undefined }) : null;
  const digest = (code: string) => createHash('sha256').update(code).digest('hex');
  afterAll(async () => {
    await client?.end({ timeout: 1 }).catch(() => undefined);
  });

  const store = new PostgresTelegramStore(client!);
  const now = new Date('2026-11-25T10:00:00Z');

  it('a code links once, even when two chats send it at the same moment', async () => {
    const user = `u-${randomUUID()}`;
    const code = digest(randomUUID());
    await store.putCode(user, code, new Date(now.getTime() + 600_000));
    const chats = [`c-${randomUUID()}`, `c-${randomUUID()}`];
    const outs = await Promise.all(chats.map((c) => store.redeemCode(code, { chatId: c, handle: '@jcd21' }, now)));
    expect(outs.filter((o) => o.ok)).toHaveLength(1);
    expect(outs.filter((o) => !o.ok)).toEqual([{ ok: false, reason: 'invalid' }]);
    expect((await store.linkByUser(user))?.linkedAt.toISOString()).toBe(now.toISOString());
    expect((await store.linkByUser(user))?.handle).toBe('@jcd21');
  });

  it('an expired code and a replaced code link nothing', async () => {
    const user = `u-${randomUUID()}`;
    const first = digest(randomUUID());
    const second = digest(randomUUID());
    await store.putCode(user, first, new Date(now.getTime() + 600_000));
    await store.putCode(user, second, new Date(now.getTime() + 600_000));
    expect(await store.redeemCode(first, { chatId: `c-${randomUUID()}`, handle: null }, now)).toEqual({ ok: false, reason: 'invalid' });
    expect(await store.redeemCode(second, { chatId: `c-${randomUUID()}`, handle: null }, new Date(now.getTime() + 600_000))).toEqual({
      ok: false,
      reason: 'invalid',
    });
  });

  it('a chat linked to one person is refused for another', async () => {
    const [a, b] = [`u-${randomUUID()}`, `u-${randomUUID()}`];
    const chat = `c-${randomUUID()}`;
    const [ca, cb] = [digest(randomUUID()), digest(randomUUID())];
    await store.putCode(a, ca, new Date(now.getTime() + 600_000));
    await store.putCode(b, cb, new Date(now.getTime() + 600_000));
    expect((await store.redeemCode(ca, { chatId: chat, handle: null }, now)).ok).toBe(true);
    expect(await store.redeemCode(cb, { chatId: chat, handle: null }, now)).toEqual({ ok: false, reason: 'chat_taken' });
  });

  it('a chat that no longer takes us waits for nothing, until it takes us again', async () => {
    const user = `u-${randomUUID()}`;
    const chatId = `c-${randomUUID()}`;
    const code = digest(randomUUID());
    await store.putCode(user, code, new Date(now.getTime() + 600_000));
    await store.redeemCode(code, { chatId, handle: null }, now);
    const alert = { userId: user, alertKey: 'rang:1', text: 'Filled', at: now };
    expect(await store.claimAlert(alert)).toBe(true);
    expect(await store.claimAlert(alert)).toBe(false);
    const mine = async (since = now) => (await store.unsent(10_000, since)).filter((one) => one.userId === user);
    expect(await mine()).toEqual([{ ...alert, chatId }]);
    expect(await mine(new Date(now.getTime() + 1))).toEqual([]);
    await store.setLost(chatId, now);
    await store.setLost(chatId, new Date(now.getTime() + 60_000));
    expect((await store.linkByUser(user))?.lostAt).toEqual(now);
    expect(await mine()).toEqual([]);
    await store.setLost(chatId, null);
    expect(await mine()).toHaveLength(1);
    await store.markSent(user, 'rang:1', now);
    expect(await mine()).toEqual([]);
  });
});

describe.skipIf(!available)('notify prefs on the shared test database', () => {
  const AUTHOR = 'n0t1f7be-3333-4333-8333-333333333333';
  const APPROVER = 'n0t1f7be-4444-4444-8444-444444444444';

  const REQUIRED_TABLES = ['notify.preference_commands', 'notify.notices', 'notify.notice_approval_uses'] as const;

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

  beforeAll(async () => {
    await assertMigratedShape(sql!);
    await cleanup(sql!);
  });

  afterAll(async () => {
    await cleanup(sql!).catch(() => undefined);
  });

  it('refuses a published notice edit and keeps the id', async () => {
    const board = new NoticeBoard(
      new PostgresNoticeStore(sql!),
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
    await expect(sql!`UPDATE notify.notices SET title = 'Changed' WHERE id = ${published.id}`).rejects.toThrow(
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

describe.skipIf(!available)('PostgresTargetRateLimiter — a try that reached nobody is given back', () => {
  it('counts early answers on their own and never gives back more than was taken', async () => {
    const limiter = new PostgresTargetRateLimiter(sql!, { register: { max: 1, windowMs: 60_000 }, early: { max: 1, windowMs: 60_000 } });
    const person = randomUUID();
    await limiter.giveBack(person, 'push', 'register');
    expect(await limiter.tryTake(person, 'push', 'register')).toBe(true);
    expect(await limiter.tryTake(person, 'push', 'register')).toBe(false);
    expect(await limiter.tryTake(person, 'push', 'early')).toBe(true);
    expect(await limiter.tryTake(person, 'push', 'early')).toBe(false);
    await limiter.giveBack(person, 'push', 'register');
    await limiter.giveBack(person, 'push', 'register');
    expect(await limiter.tryTake(person, 'push', 'register')).toBe(true);
    expect(await limiter.tryTake(person, 'push', 'register')).toBe(false);
  });
});
