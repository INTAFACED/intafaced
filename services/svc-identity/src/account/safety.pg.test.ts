import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { AuthService } from '../auth/auth-service.js';
import type { FactorActor } from '../auth/factor-gate.js';
import { RankService } from '../rank/rank-service.js';

function testDatabaseUrl(): string {
  const raw = process.env.TEST_DATABASE_URL?.trim();
  if (!raw) return 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
  const url = new URL(raw);
  const name = url.pathname.replace(/^\//, '');
  if (!name.endsWith('_test')) url.pathname = '/intafaced_test';
  return url.toString();
}

const TEST_URL = testDatabaseUrl();
const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '../../drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((file) => file.endsWith('.sql') && !file.endsWith('.down.sql'))
  .sort()
  .map((file) => readFileSync(join(drizzleDir, file), 'utf8'));

const tokenConfig = {
  secret: 'an-identity-safety-pg-test-signing-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
  refreshTtlSeconds: 2_592_000,
};

const available = await postgresAvailable(TEST_URL);

if (!available) {
  describe.skip('step-up extras and location signal (Postgres unavailable)', () => {
    it('skipped', () => undefined);
  });
} else {
  const db: TestDb = await createTestDb({
    service: 'identity',
    url: TEST_URL,
    migrations: migrations.map((body) => (schema: string) => rewriteSchemaSql(body, 'identity', schema)),
  });
  const bus = new MemoryEventBus('svc-identity');
  const rank = new RankService(db.sql, bus);
  const auth = new AuthService(db.sql, bus, rank, tokenConfig, undefined, undefined, undefined, undefined, 5);
  await rank.seedTiers();
  let n = 0;
  const PASSWORD = 'correct horse battery staple';
  const person = async () => {
    const handle = `sf${process.pid}${++n}`;
    const tokens = await auth.register({ handle, email: `${handle}@example.com`, password: PASSWORD, region: 'DE' });
    return { ...tokens, handle };
  };
  const me: FactorActor = { delegated: false, privileged: false, mfa: false };

  afterAll(async () => {
    await db.drop();
  });

  describe('step-up extras (BK-safe-01)', () => {
    it('a change takes the person’s own password, and an API key or sub-account is refused', async () => {
      const u = await person();
      await expect(auth.confirmOwner({ userId: u.userId, actor: me, password: 'wrong password here' })).rejects.toMatchObject({
        code: 'auth.invalid_credentials',
      });
      await expect(auth.confirmOwner({ userId: u.userId, actor: me, password: PASSWORD })).resolves.toBeUndefined();
      await expect(auth.confirmOwner({ userId: u.userId, actor: { ...me, delegated: true }, password: PASSWORD })).rejects.toMatchObject({
        code: 'auth.mfa_required',
      });
    });
  });
}
