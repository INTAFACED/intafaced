/**
 * `auth.logout` with an access token (no refresh token or cookie) against real Postgres:
 * - A signed-in person calling `auth.logout` with only their access token revokes their session (`sid`)
 *   and its refresh chain, so signed-in doors and refreshes refuse that session while other logins stay live.
 * - An anonymous caller with no principal and no refresh material still gets `{ ok: true }` without revealing anything.
 * - An API-key, sub-account or service-forwarded principal cannot use `auth.logout` to end the owner's session.
 */
import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { createNavigatorSessionStore } from '../agents/navigator-session-store.js';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { RankService } from '../rank/rank-service.js';
import { createIdentityRouter } from '../router.js';
import { AuthService } from './auth-service.js';

function testDatabaseUrl(): string {
  const raw = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
  const url = new URL(raw);
  const name = url.pathname.replace(/^\//, '').split('/')[0] ?? '';
  if (name.length > 0 && !name.endsWith('_test')) url.pathname = '/intafaced_test';
  return url.toString();
}

const DATABASE_URL = testDatabaseUrl();
const PASSWORD = 'correct horse battery staple';
const tokenConfig = {
  secret: 'an-identity-logout-session-test-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
  refreshTtlSeconds: 2_592_000,
};
const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((name) => name.endsWith('.sql') && !name.endsWith('.down.sql'))
  .sort()
  .map((name) => readFileSync(join(drizzleDir, name), 'utf8'));

const available = await postgresAvailable(DATABASE_URL);

if (!available) {
  describe.skip('auth.logout with access token (Postgres unavailable)', () => {
    it('skipped', () => undefined);
  });
} else {
  const db: TestDb = await createTestDb({
    service: 'identity_logout_session',
    url: DATABASE_URL,
    migrations: migrations.map((body) => (schema: string) => rewriteSchemaSql(body, 'identity', schema)),
  });
  const bus = new MemoryEventBus('svc-identity');
  const rank = new RankService(db.sql, bus);
  const auth = new AuthService(db.sql, bus, rank, tokenConfig, undefined, randomBytes(32).toString('base64'), undefined, undefined, 25);
  const appRouter = createIdentityRouter(auth, rank, { registrationOpen: true });
  const navigatorStore = createNavigatorSessionStore(db.sql);

  let n = 0;
  beforeEach(async () => {
    await db.truncateAll();
    await rank.seedTiers();
  });
  afterAll(async () => {
    await db.drop();
  });

  async function register() {
    const handle = `logout${process.pid}x${++n}`;
    return {
      handle,
      session: await auth.register({ handle, email: `${handle}@example.com`, password: PASSWORD, region: 'DE' }),
    };
  }

  async function callerFor(token: string | null, service: string | null = null) {
    return appRouter.createCaller({
      principal: token ? await verifyAccessToken(token, tokenConfig) : null,
      service,
      region: 'DE',
      requestId: 'req-logout',
    });
  }

  async function refusalOf(run: Promise<unknown>): Promise<{ trpcCode: string | undefined; appCode: string | undefined }> {
    try {
      await run;
    } catch (err) {
      const e = err as { code?: string; cause?: { code?: string } };
      return { trpcCode: e.code, appCode: e.cause?.code };
    }
    throw new Error('expected a refusal');
  }

  describe('auth.logout with access token only', () => {
    it('revokes the signed-in session so a signed-in door and refresh refuse it, while leaving other logins live', async () => {
      const { handle, session: primary } = await register();
      const other = await auth.login({ identifier: handle, password: PASSWORD });
      const { id: subAccountId } = await auth.createSubAccount(primary.userId, 'desk');

      const caller = await callerFor(primary.accessToken);
      await expect(caller.auth.subAccountSession({ subAccountId })).resolves.toMatchObject({
        userId: primary.userId,
        subAccountId,
      });
      await expect(auth.assertSessionLive(primary.sessionId)).resolves.toEqual({
        id: primary.sessionId,
        userId: primary.userId,
      });

      await expect(caller.auth.logout({})).resolves.toEqual({ ok: true });

      expect(await refusalOf(caller.auth.subAccountSession({ subAccountId }))).toEqual({
        trpcCode: 'UNAUTHORIZED',
        appCode: 'auth.session_invalid',
      });
      await expect(auth.assertSessionLive(primary.sessionId)).rejects.toMatchObject({ code: 'auth.session_revoked' });
      await expect(auth.refresh(primary.refreshToken)).rejects.toMatchObject({ code: 'auth.session_invalid' });

      await expect(auth.assertSessionLive(other.sessionId)).resolves.toEqual({
        id: other.sessionId,
        userId: other.userId,
      });
      await expect(auth.refresh(other.refreshToken)).resolves.toMatchObject({ userId: other.userId });
    });

    it('revokes the entire refresh chain from an earlier sid and still revokes when an unknown refresh token is also sent', async () => {
      const { session: s0 } = await register();
      const { id: subAccountId } = await auth.createSubAccount(s0.userId, 'desk');
      const s1 = await auth.refresh(s0.refreshToken);
      const s2 = await auth.refresh(s1.refreshToken);

      await navigatorStore.publishSession({ sessionId: s2.sessionId, userId: s2.userId, status: 'open' });

      const staleCaller = await callerFor(s0.accessToken);
      await expect(staleCaller.auth.logout({})).resolves.toEqual({ ok: true });

      const tipCaller = await callerFor(s2.accessToken);
      expect(await refusalOf(tipCaller.auth.subAccountSession({ subAccountId }))).toEqual({
        trpcCode: 'UNAUTHORIZED',
        appCode: 'auth.session_invalid',
      });
      await expect(auth.assertSessionLive(s2.sessionId)).rejects.toMatchObject({ code: 'auth.session_revoked' });
      await expect(auth.refresh(s2.refreshToken)).rejects.toMatchObject({ code: 'auth.session_invalid' });
      await expect(navigatorStore.readSession(s2.sessionId)).resolves.toMatchObject({ status: 'closed' });

      const { session: t0 } = await register();
      const t1 = await auth.refresh(t0.refreshToken);
      const tipWithBogus = await callerFor(t1.accessToken);
      await expect(tipWithBogus.auth.logout({ refreshToken: 'not-a-real-refresh-token' })).resolves.toEqual({ ok: true });
      await expect(auth.assertSessionLive(t1.sessionId)).rejects.toMatchObject({ code: 'auth.session_revoked' });
      await expect(auth.refresh(t1.refreshToken)).rejects.toMatchObject({ code: 'auth.session_invalid' });
      await expect(auth.refresh(t0.refreshToken)).rejects.toMatchObject({ code: 'auth.session_reused' });
    });

    it('answers ok with no principal and no refresh material without revealing anything or revoking live sessions', async () => {
      const { session: live } = await register();
      const anon = await callerFor(null);

      await expect(anon.auth.logout({})).resolves.toEqual({ ok: true });
      await expect(anon.auth.logout(undefined)).resolves.toEqual({ ok: true });

      await expect(auth.assertSessionLive(live.sessionId)).resolves.toEqual({
        id: live.sessionId,
        userId: live.userId,
      });
    });

    it('prevents API-key, sub-account, and service-forwarded principals from ending the owner session', async () => {
      const { session: owner } = await register();
      const { id: subAccountId } = await auth.createSubAccount(owner.userId, 'desk');
      const ownerCaller = await callerFor(owner.accessToken);

      const subSession = await ownerCaller.auth.subAccountSession({ subAccountId });
      const subCaller = await callerFor(subSession.accessToken);

      const base = await verifyAccessToken(owner.accessToken, tokenConfig);
      const createdKey = await auth.createApiKey({
        userId: owner.userId,
        name: 'bot',
        scopes: ['identity:read'],
        grantorScopes: base.scopes,
      });
      const keyTokens = await auth.exchangeApiKey(createdKey.key);
      const keyCaller = await callerFor(keyTokens.accessToken);

      const { token: keyWithOwnerSid } = await issueAccessToken(
        {
          userId: owner.userId,
          sessionId: owner.sessionId,
          scopes: [...base.scopes],
          tier: 'none',
          mfa: false,
          apiKeyId: createdKey.id,
        },
        tokenConfig,
      );
      const keyOwnerSidCaller = await callerFor(keyWithOwnerSid);
      const serviceCaller = await callerFor(owner.accessToken, 'svc-trade');

      for (const delegated of [subCaller, keyCaller, keyOwnerSidCaller, serviceCaller]) {
        expect(await refusalOf(delegated.auth.logout({}))).toEqual({
          trpcCode: 'FORBIDDEN',
          appCode: 'auth.person_session_required',
        });
      }

      // Even with an unknown refresh token in the body, a delegated principal never falls back to owner.sid.
      await expect(subCaller.auth.logout({ refreshToken: 'not-a-real-refresh-token' })).resolves.toEqual({ ok: true });
      await expect(keyOwnerSidCaller.auth.logout({ refreshToken: 'not-a-real-refresh-token' })).resolves.toEqual({ ok: true });

      await expect(auth.assertSessionLive(owner.sessionId)).resolves.toEqual({
        id: owner.sessionId,
        userId: owner.userId,
      });
      await expect(ownerCaller.auth.subAccountSession({ subAccountId })).resolves.toMatchObject({
        userId: owner.userId,
        subAccountId,
      });
      await expect(auth.refresh(owner.refreshToken)).resolves.toMatchObject({ userId: owner.userId });
    });
  });
}
