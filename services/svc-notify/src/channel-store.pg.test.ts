import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import { applyMigrations, assertTestDatabase, postgresAvailable } from '@intafaced/db';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { PostgresTargetStore } from './channel-store.js';

const URL = process.env.TEST_DATABASE_URL_NOTIFY ?? 'postgres://svc_notify:svc_notify@localhost:5433/intafaced_test';
const here = dirname(fileURLToPath(import.meta.url));

const available = await postgresAvailable(URL);
const USER = '33333333-3333-4333-8333-333333333333';
const OTHER_USER = '44444444-4444-4444-8444-444444444444';

const sql = available ? postgres(URL, { max: 2, onnotice: () => undefined }) : null;

if (available && sql) {
  await assertTestDatabase(sql, 'svc-notify channel-store.pg.test');
  await applyMigrations(sql, { schema: 'notify', dir: join(here, '..', 'drizzle'), log: () => undefined });
}

afterAll(async () => {
  await sql?.end({ timeout: 1 }).catch(() => undefined);
});

describe.skipIf(!available)('PostgresTargetStore — verified and unverified are different questions', () => {
  const store = () => new PostgresTargetStore(sql!);

  beforeEach(async () => {
    await sql!`DELETE FROM notify.channel_targets WHERE user_id IN (${USER}, ${OTHER_USER})`;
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
