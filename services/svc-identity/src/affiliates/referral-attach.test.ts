import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { postgresAvailable, rewriteSchemaSql } from '@intafaced/db';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { ReferralService } from './referral-service.js';
import { ShareService } from './share-service.js';

const REF = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const FRIEND = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const OTHER = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzleDir, f), 'utf8'));

const available = await postgresAvailable(URL);

if (!available) {
  describe.skip('referral attach SQL (Postgres unavailable)', () => {
    it('skipped', () => undefined);
  });
} else {
  const db = await createTestDb({
    service: 'identity',
    url: URL,
    migrations: migrations.map((body) => (schema: string) => rewriteSchemaSql(body, 'identity', schema)),
  });
  const referral = new ReferralService(db.sql);
  const share = new ShareService(db.sql);

  async function seedUser(id: string, handle: string) {
    await db.sql`
      INSERT INTO users (id, handle, email, password_hash, status, created_at)
      VALUES (${id}, ${handle}, ${handle + '@example.com'}, 'x', 'active', now())
    `;
  }
  const edges = async () => (await db.sql`SELECT user_id FROM referral_edges`).length;

  beforeEach(async () => {
    await db.truncateAll();
    await seedUser(REF, 'referrer');
    await seedUser(FRIEND, 'friend');
    await seedUser(OTHER, 'other');
  });

  afterAll(async () => {
    await db.drop();
  });

  describe('the link somebody sends to a friend', () => {
    // Catches: a second press that makes the first link worthless, and a friend counted for somebody else.
    it('is one for each person, leads to them, and counts only who came by it', async () => {
      expect(await share.shareOf(REF)).toEqual({ token: null, joined: 0 });
      const [one, same] = await Promise.all([share.makeShare(REF), share.makeShare(REF)]);
      expect(one.token).toBe(same.token);
      const other = await share.makeShare(OTHER);
      expect(other.token).not.toBe(one.token);
      await referral.attribute({ userId: FRIEND, referrerId: (await share.referrerOf(one.token!))! });
      expect(await share.shareOf(REF)).toEqual({ token: one.token, joined: 1 });
      expect(await share.shareOf(OTHER)).toEqual({ token: other.token, joined: 0 });
      // Whoever came stays counted after the quiet period ended what the two had.
      await db.sql`DELETE FROM referral_edges WHERE user_id = ${FRIEND}`;
      await db.sql`INSERT INTO referral_lapses (user_id, referrer_id, attributed_at, last_activity_at, period_seconds) VALUES (${FRIEND}, ${REF}, now(), now(), 60)`;
      expect(await share.shareOf(REF)).toEqual({ token: one.token, joined: 1 });
      await share.revokeShare(REF);
      expect(await share.referrerOf(one.token!)).toBeNull();
      expect((await share.makeShare(REF)).token).not.toBe(one.token);
    });
  });

  describe('attaching a referrer at sign-up', () => {
    it('attaches once; a second attach is refused', async () => {
      const edge = await referral.attribute({ userId: FRIEND, referrerId: REF });
      expect(edge.referrerId).toBe(REF);
      await expect(referral.attribute({ userId: FRIEND, referrerId: OTHER })).rejects.toMatchObject({
        code: 'referral.already_set',
      });
      expect(await edges()).toBe(1);
    });

    it('a cycle is refused', async () => {
      await referral.attribute({ userId: FRIEND, referrerId: REF });
      await expect(referral.attribute({ userId: REF, referrerId: FRIEND })).rejects.toMatchObject({
        code: 'referral.cycle',
      });
    });
  });
}
