import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { postgresAvailable, rewriteSchemaSql } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { RankService } from '../rank/rank-service.js';
import { AuthService } from './auth-service.js';
import { readSecurityLog } from './security-log.js';

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
const drizzle = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

if (!(await postgresAvailable(URL))) throw new Error('postgres unavailable');
const db = await createTestDb({
  service: 'identity',
  url: URL,
  migrations: migrations.map((body) => (schema: string) => rewriteSchemaSql(body, 'identity', schema)),
});
const bus = new MemoryEventBus('svc-identity');
const rank = new RankService(db.sql, bus);
const auth = new AuthService(
  db.sql,
  bus,
  rank,
  {
    secret: randomBytes(32).toString('hex'),
    issuer: 'intafaced',
    audience: 'intafaced.api',
    accessTtlSeconds: 900,
    refreshTtlSeconds: 86_400,
  },
  { rpID: 'localhost', rpName: 'INTAFACED', origin: 'http://localhost:3000' },
  randomBytes(32).toString('base64'),
  undefined,
  undefined,
  25,
);

describe('the security log (#15392)', () => {
  afterAll(() => db.drop());

  // Catches: the Account screen's security log leaking another person's events, or a revoked key shown twice (#15392); only a real database shows the union of sessions, factors, keys and freezes.
  it('lists one row a sign-in, with how it was made, then factor, key and freeze changes, newest first, for one person only', async () => {
    await rank.seedTiers();
    const password = randomBytes(12).toString('hex');
    const made = await auth.register({ handle: 'seclog1', email: 'seclog1@example.com', password });
    const other = await auth.register({ handle: 'seclog2', email: 'seclog2@example.com', password });
    const { userId } = made;
    await auth.refresh(made.refreshToken);
    await db.sql`UPDATE sessions SET created_at = '2026-12-01T00:00:00Z' WHERE user_id = ${userId} AND signin_method IS NOT NULL`;
    await db.sql`INSERT INTO security_factor_events (user_id, change, notice_key, changed_at) VALUES (${userId}, 'totp_added', 'totp', '2026-12-02T00:00:00Z')`;
    await db.sql`INSERT INTO security_factor_events (user_id, change, notice_key, changed_at) VALUES (${other.userId}, 'passkey_added', 'passkey', '2026-12-09T00:00:00Z')`;
    await db.sql`INSERT INTO security_factor_events (user_id, change, notice_key, changed_at) VALUES (${userId}, 'api_key_revoked', 'key', '2026-12-05T00:00:00Z')`;
    await db.sql`INSERT INTO account_self_freezes (user_id, reason, since, lifted_at) VALUES (${userId}, 'personal', '2026-12-03T00:00:00Z', '2026-12-04T00:00:00Z')`;

    const log = await readSecurityLog(db.sql, userId, 10);
    expect(log.more).toBe(false);
    expect(log.events.map((e) => [e.kind, e.method, e.at.slice(0, 10)])).toEqual([
      ['account_unfrozen', null, '2026-12-04'],
      ['account_frozen', null, '2026-12-03'],
      ['totp_added', null, '2026-12-02'],
      ['signed_in', 'sign_up', '2026-12-01'],
    ]);
    const page = await readSecurityLog(db.sql, userId, 2);
    expect([page.events.length, page.more]).toEqual([2, true]);
  });
});
