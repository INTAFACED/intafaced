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
    await sql!`DELETE FROM notify.channel_targets WHERE user_id = ${USER}`;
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
});
