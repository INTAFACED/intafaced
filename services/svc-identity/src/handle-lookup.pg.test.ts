import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, afterAll } from 'vitest';
import { MemoryEventBus } from '@intafaced/events';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { SESSION_SCOPES, issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import type { Context } from '@intafaced/contracts';
import { createTestDb } from './fixture-truncate.testkit.js';
import { AuthService } from './auth/auth-service.js';
import { RankService } from './rank/rank-service.js';
import { createIdentityRouter } from './router.js';
import { PgHandleLookupLimiter } from './handle-lookup.js';

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', 'drizzle');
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
} else {
  const db: TestDb = await createTestDb({
    service: 'identity_handle',
    url: URL,
    migrations: migrations.map((body) => (schema: string) => rewriteSchemaSql(body, 'identity', schema)),
  });
  const bus = new MemoryEventBus('svc-identity');
  const rank = new RankService(db.sql, bus);
  const auth = new AuthService(db.sql, bus, rank, tokenConfig);
  const router = createIdentityRouter(auth, rank, { registrationOpen: true });

  afterAll(async () => {
    await db.drop();
  });

  async function signUp(handle: string) {
    const s = await auth.register({ handle, email: `${handle}@example.com`, password: 'correct horse battery staple', region: 'DE' });
    return s.userId;
  }

  async function as(userId: string) {
    const { token } = await issueAccessToken(
      { userId, sessionId: '44444444-4444-4444-8444-444444444444', scopes: [...SESSION_SCOPES], tier: 'none', mfa: true },
      tokenConfig,
    );
    const ctx: Context = { principal: await verifyAccessToken(token, tokenConfig), service: null, region: 'DE', requestId: 'r' };
    return router.createCaller(ctx);
  }

  describe('the shared people-lookup budget (real Postgres, #4689)', () => {
    const limit = { max: 3, windowMs: 60_000 };

    async function replicaAs(userId: string, now: () => Date) {
      const replica = createIdentityRouter(auth, rank, {
        registrationOpen: true,
        handleLookupLimiter: new PgHandleLookupLimiter(db.sql, limit, now),
      });
      const { token } = await issueAccessToken(
        { userId, sessionId: '55555555-5555-4555-8555-555555555555', scopes: [...SESSION_SCOPES], tier: 'none', mfa: true },
        tokenConfig,
      );
      const ctx: Context = { principal: await verifyAccessToken(token, tokenConfig), service: null, region: 'DE', requestId: 'r' };
      return replica.createCaller(ctx);
    }

    it('gives one person one budget across two replicas, and a new window refills it', async () => {
      const me = await signUp('Budget_Owner');
      await signUp('Budget_Target');
      let t = new Date('2026-11-13T10:00:00Z').getTime();
      const now = () => new Date(t);
      const a = await replicaAs(me, now);
      const b = await replicaAs(me, now);
      await a.users.resolveHandle({ handle: 'budget_target' });
      await b.users.resolveHandle({ handle: 'budget_target' });
      await a.users.resolveHandle({ handle: 'budget_target' });
      for (const api of [a, b]) {
        await expect(api.users.resolveHandle({ handle: 'budget_target' })).rejects.toMatchObject({ code: 'TOO_MANY_REQUESTS' });
      }
      const [row] = await db.sql<{ hits: number }[]>`SELECT hits FROM handle_lookup_budget WHERE user_id = ${me}`;
      expect(row?.hits).toBe(3);
      t += 60_000;
      await expect(b.users.resolveHandle({ handle: 'budget_target' })).resolves.toMatchObject({ found: true });
      const [after] = await db.sql<{ hits: number }[]>`SELECT hits FROM handle_lookup_budget WHERE user_id = ${me}`;
      expect(after?.hits).toBe(1);
    });

    it('lets at most the budget through when lookups arrive at once from several replicas', async () => {
      const me = await signUp('Burst_Caller');
      const now = () => new Date('2026-11-13T11:00:00Z');
      const limiters = [0, 1, 2].map(() => new PgHandleLookupLimiter(db.sql, limit, now));
      const taken = await Promise.all(Array.from({ length: 12 }, (_, i) => limiters[i % 3]!.tryTake(me)));
      expect(taken.filter(Boolean)).toHaveLength(3);
    });

    it('keeps one person’s budget apart from another’s', async () => {
      const one = await signUp('Budget_One');
      const two = await signUp('Budget_Two');
      const limiter = new PgHandleLookupLimiter(db.sql, limit, () => new Date('2026-11-13T12:00:00Z'));
      for (let i = 0; i < 3; i++) expect(await limiter.tryTake(one)).toBe(true);
      expect(await limiter.tryTake(one)).toBe(false);
      expect(await limiter.tryTake(two)).toBe(true);
    });

    it('refuses a caller with no user row instead of failing', async () => {
      const limiter = new PgHandleLookupLimiter(db.sql, limit, () => new Date('2026-11-13T13:00:00Z'));
      expect(await limiter.tryTake('99999999-9999-4999-8999-999999999999')).toBe(false);
    });
  });
}
