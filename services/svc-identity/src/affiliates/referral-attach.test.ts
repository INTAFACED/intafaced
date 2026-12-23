import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { postgresAvailable, rewriteSchemaSql } from '@intafaced/db';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { ReferralService } from './referral-service.js';

const REF = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const FRIEND = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const OLD = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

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

  async function seedUser(id: string, handle: string, ageSeconds = 0) {
    await db.sql`
      INSERT INTO users (id, handle, email, password_hash, status, created_at)
      VALUES (${id}, ${handle}, ${handle + '@example.com'}, 'x', 'active', now() - make_interval(secs => ${ageSeconds}))
    `;
  }
  const edges = async () => (await db.sql`SELECT user_id FROM referral_edges`).length;

  beforeEach(async () => {
    await db.truncateAll();
    await seedUser(REF, 'referrer');
    await seedUser(FRIEND, 'friend');
    await seedUser(OLD, 'oldtimer', 3600);
  });

  afterAll(async () => {
    await db.drop();
  });

  describe('late attach through a link', () => {
    it('inside the window attaches once; a second attach is refused', async () => {
      const edge = await referral.attribute({ userId: FRIEND, referrerId: REF }, { windowSeconds: 600 });
      expect(edge.referrerId).toBe(REF);
      await expect(referral.attribute({ userId: FRIEND, referrerId: OLD }, { windowSeconds: 600 })).rejects.toMatchObject({
        code: 'referral.already_set',
      });
      expect(await edges()).toBe(1);
    });

    it('an account older than the window is refused and nothing is written', async () => {
      await expect(referral.attribute({ userId: OLD, referrerId: REF }, { windowSeconds: 600 })).rejects.toMatchObject({
        code: 'referral.attach_window_closed',
      });
      expect(await edges()).toBe(0);
    });

    it('a cycle is refused inside the window', async () => {
      await referral.attribute({ userId: FRIEND, referrerId: REF }, { windowSeconds: 600 });
      await expect(referral.attribute({ userId: REF, referrerId: FRIEND }, { windowSeconds: 600 })).rejects.toMatchObject({
        code: 'referral.cycle',
      });
    });
  });
}
