import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { MemoryEventBus } from '@intafaced/events';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { AuthService } from './auth-service.js';
import { RankService } from '../rank/rank-service.js';

/**
 * People signing up at the same moment each get their account. A bench registers TEST accounts
 * many at a time; none may be answered 500 with Postgres's serialization failure (40001) instead of an account.
 */

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
const drizzleDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzleDir, f), 'utf8'));

const tokenConfig = {
  secret: 'an-identity-test-signing-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
  refreshTtlSeconds: 2_592_000,
};

const available = await postgresAvailable(URL);

if (!available) {
  describe.skip('concurrent sign-up (Postgres unavailable)', () => {
    it('skipped', () => undefined);
  });
} else {
  const db: TestDb = await createTestDb({
    service: 'identity_register_race',
    url: URL,
    migrations: migrations.map((body) => (schema: string) => rewriteSchemaSql(body, 'identity', schema)),
  });
  const bus = new MemoryEventBus('svc-identity');
  const rank = new RankService(db.sql, bus);
  const auth = new AuthService(db.sql, bus, rank, tokenConfig);

  afterAll(async () => {
    await db.drop();
  });

  const PASSWORD = 'correct horse battery staple';
  const signUp = (handle: string, email = `${handle}@example.com`) => auth.register({ handle, email, password: PASSWORD, region: 'DE' });

  describe('auth.register under concurrent sign-ups (real Postgres)', () => {
    it(
      'gives every one of 64 people signing up at the same moment their own account, four bursts running',
      { timeout: 120_000 },
      async () => {
        for (let round = 0; round < 4; round++) {
          const people = Array.from({ length: 64 }, (_, i) => `race_${round}_${i}`);
          const settled = await Promise.allSettled(people.map((handle) => signUp(handle)));
          const failed = settled.flatMap((s, i) =>
            s.status === 'rejected' ? [`${people[i]}: ${String((s.reason as { code?: string }).code)} ${String(s.reason)}`] : [],
          );
          expect(failed).toEqual([]);
          const ids = settled.map((s) => (s.status === 'fulfilled' ? s.value.userId : null));
          expect(new Set(ids).size).toBe(people.length);
          const [row] = await db.sql<
            Array<{ n: string }>
          >`SELECT count(*)::text AS n FROM users WHERE handle LIKE ${`race\\_${round}\\_%`}`;
          expect(row!.n).toBe(String(people.length));
        }
      },
    );

    it(
      'two people racing for one email: one account, and the other is told the email is taken, never a 500',
      { timeout: 60_000 },
      async () => {
        const settled = await Promise.allSettled([signUp('same_mail_a', 'same@example.com'), signUp('same_mail_b', 'SAME@example.com')]);
        expect(settled.filter((s) => s.status === 'fulfilled')).toHaveLength(1);
        const refused = settled.flatMap((s) => (s.status === 'rejected' ? [s.reason as { code?: string }] : []));
        expect(refused.map((e) => e.code)).toEqual(['auth.email_taken']);
        const [row] = await db.sql<Array<{ n: string }>>`SELECT count(*)::text AS n FROM users WHERE email = 'same@example.com'`;
        expect(row!.n).toBe('1');
      },
    );

    it(
      'two people racing for one handle in different casing: one account, and the other is told the handle is taken',
      { timeout: 60_000 },
      async () => {
        const settled = await Promise.allSettled([signUp('Same_Handle', 'h1@example.com'), signUp('same_handle', 'h2@example.com')]);
        expect(settled.filter((s) => s.status === 'fulfilled')).toHaveLength(1);
        const refused = settled.flatMap((s) => (s.status === 'rejected' ? [s.reason as { code?: string }] : []));
        expect(refused.map((e) => e.code)).toEqual(['auth.handle_taken']);
      },
    );
  });
}
