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
import { createSessionSettingsRouter, SESSION_SETTING_OUT_OF_RANGE } from './auth/session-limits.js';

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
    it('refuses a refresh past the owner’s idle time with auth.session_idle and ends that sign-in', async () => {
      const { handle } = await account();
      const first = await login(handle);
      await idleFor(first.sessionId, 61);
      await expect(auth.refresh(first.refreshToken)).rejects.toMatchObject({ code: 'auth.session_idle' });
      const [row] = await db.sql<Array<{ revoked: boolean }>>`SELECT revoked FROM sessions WHERE id = ${first.sessionId}`;
      expect(row!.revoked).toBe(true);
    });

    it('refuses an own time longer than the owner’s or shorter than an access token’s life, and changes nothing', async () => {
      const { handle, userId } = await account();
      const first = await login(handle);
      const me = await caller(userId, first.sessionId);
      await me.setIdleSignout({ seconds: 1800 });
      for (const seconds of [3601, 899]) {
        await expect(me.setIdleSignout({ seconds })).rejects.toThrow(SESSION_SETTING_OUT_OF_RANGE);
        await expect(me.setIdleSignout({ seconds })).rejects.toMatchObject({ cause: { code: SESSION_SETTING_OUT_OF_RANGE } });
      }
      expect((await me.sessionSettings({})).own.idleSeconds).toBe(1800);
      expect((await me.setIdleSignout({ seconds: null })).appliedIdleSeconds).toBe(3600);
    });

    it('keeps the idle time running across a refresh the app made with no use since the last (an unused tab’s timer)', async () => {
      const { handle } = await account();
      const first = await login(handle);
      await idleFor(first.sessionId, 40);
      const timed = await auth.refresh(first.refreshToken, { idle: true });
      await idleFor(timed.sessionId, 21);
      await expect(auth.refresh(timed.refreshToken, { idle: true })).rejects.toMatchObject({ code: 'auth.session_idle' });
    });
  });

  describe('signed-in device limit (I-signin-sessions-06)', () => {
    it('ends the device signed in on longest ago even when it was refreshed most recently', async () => {
      const { handle, userId } = await account();
      await db.sql`UPDATE sessions SET created_at = created_at - interval '3 days' WHERE user_id = ${userId}`;
      const first = await login(handle);
      await db.sql`UPDATE sessions SET created_at = created_at - interval '2 days' WHERE id = ${first.sessionId}`;
      const second = await login(handle);
      await db.sql`UPDATE sessions SET created_at = created_at - interval '1 day' WHERE id = ${second.sessionId}`;
      await login(handle);
      const refreshed = await auth.refresh(first.refreshToken);
      expect((await firstSignIns(userId))[0]).toBe(await familyOf(first.sessionId));
      await login(handle);
      await expect(auth.refresh(refreshed.refreshToken)).rejects.toMatchObject({ code: 'auth.session_invalid' });
      expect(await liveFamilies(userId)).toContain(await familyOf(second.sessionId));
    });

    it('signs an ended device out without ending the others when it presents an older token again', async () => {
      const { handle, userId } = await account();
      const first = await login(handle);
      await auth.refresh(first.refreshToken);
      await login(handle);
      await login(handle);
      await login(handle);
      await expect(auth.refresh(first.refreshToken)).rejects.toMatchObject({ code: 'auth.session_invalid' });
      expect(await liveFamilies(userId)).toHaveLength(3);
    });

    it('holds the limit when sign-ins race: the users row lock makes them take turns', async () => {
      const { handle, userId } = await account();
      await Promise.all(Array.from({ length: 6 }, () => login(handle)));
      expect(await liveFamilies(userId)).toHaveLength(3);
    });
  });
}
