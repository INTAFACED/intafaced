import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { MemoryEventBus } from '@intafaced/events';
import { issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import type { Context } from '@intafaced/contracts';
import { rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { createTestDb } from './fixture-truncate.testkit.js';
import { AuthService } from './auth/auth-service.js';
import { RankService } from './rank/rank-service.js';
import { createSessionSettingsRouter } from './auth/session-limits.js';


const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
const drizzleDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzleDir, f), 'utf8'));
const tokenConfig = {
  secret: 'an-identity-session-limits-pg-test-secret',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
  refreshTtlSeconds: 2_592_000,
};
const PASSWORD = 'correct horse battery staple';

{
  const db: TestDb = await createTestDb({
    service: 'identity_session_limits',
    url: URL,
    migrations: migrations.map((body) => (schema: string) => rewriteSchemaSql(body, 'identity', schema)),
  });
  const bus = new MemoryEventBus('svc-identity');
  const limits = { idleSeconds: 3600, maxConcurrent: 3 };
  const auth = new AuthService(db.sql, bus, new RankService(db.sql, bus), tokenConfig);
  auth.setSessionLimits(limits);
  afterAll(async () => {
    await db.drop();
  });
  let counter = 0;
  const account = async () => {
    const handle = `limits${process.pid}x${++counter}`;
    await auth.register({ handle, email: `${handle}@example.com`, password: PASSWORD, region: 'DE' });
    const [user] = await db.sql<Array<{ id: string }>>`SELECT id FROM users WHERE handle = ${handle}`;
    return { handle, userId: user!.id };
  };
  const login = (handle: string) => auth.login({ identifier: handle, password: PASSWORD, device: 'Phone' });
  const idleFor = (sessionId: string, minutes: number) =>
    db.sql`
      UPDATE sessions SET created_at = created_at - make_interval(mins => ${minutes}),
        last_used_at = last_used_at - make_interval(mins => ${minutes}),
        active_at = active_at - make_interval(mins => ${minutes})
      WHERE id = ${sessionId}`;
  const firstSignIns = async (userId: string) =>
    (
      await db.sql<Array<{ family_id: string }>>`
        SELECT family_id FROM sessions WHERE user_id = ${userId}
        GROUP BY family_id HAVING bool_or(revoked = false) ORDER BY min(created_at)`
    ).map((row) => row.family_id);
  const liveFamilies = async (userId: string) =>
    (
      await db.sql<Array<{ family_id: string }>>`
        SELECT family_id FROM sessions WHERE user_id = ${userId} AND revoked = false GROUP BY family_id ORDER BY min(created_at)`
    ).map((row) => row.family_id);
  const familyOf = async (sessionId: string) =>
    (await db.sql<Array<{ family_id: string }>>`SELECT family_id FROM sessions WHERE id = ${sessionId}`)[0]!.family_id;
  const settingsRouter = createSessionSettingsRouter(db.sql, limits, tokenConfig);
  const caller = async (userId: string, sessionId: string) => {
    const { token } = await issueAccessToken(
      { userId, sessionId, scopes: ['identity:read', 'identity:write'], tier: 'none', mfa: false },
      tokenConfig,
    );
    const ctx: Context = { principal: await verifyAccessToken(token, tokenConfig), service: null, region: 'DE', requestId: 'r' };
    return settingsRouter.createCaller(ctx);
  };

  describe('idle sign-out (I-signin-sessions-06)', () => {





    it('reports the actual last use after an idle refresh', async () => {
      const { listSessions } = await import('./auth/list-sessions.js');
      const { handle, userId } = await account();
      const first = await login(handle);
      await idleFor(first.sessionId, 40);
      const before = await listSessions(db.sql, userId, 10);
      const lastUse = before.sessions.find((seat) => seat.id === first.sessionId)!.lastUsedAt;

      const rotated = await auth.refresh(first.refreshToken, { idle: true });
      const after = await listSessions(db.sql, userId, 10);
      expect(after.sessions.find((seat) => seat.id === rotated.sessionId)?.lastUsedAt).toEqual(lastUse);

      const used = await auth.refresh(rotated.refreshToken);
      const [row] = await db.sql<Array<{ created_at: Date }>>`SELECT created_at FROM sessions WHERE id = ${used.sessionId}`;
      const latest = await listSessions(db.sql, userId, 10);
      expect(latest.sessions.find((seat) => seat.id === used.sessionId)?.lastUsedAt).toEqual(row!.created_at);
    });

  });

}
