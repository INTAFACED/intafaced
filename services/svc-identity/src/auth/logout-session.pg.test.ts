import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { retainRawBody, serviceAuthHeadersForBody } from '@intafaced/contracts';
import { IDENTITY_LIVE_SIGN_INS } from '@intafaced/contracts/identity-live-sign-ins-procedures';
import { issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { createNavigatorSessionStore } from '../agents/navigator-session-store.js';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { RankService } from '../rank/rank-service.js';
import { createIdentityRouter } from '../router.js';
import { AuthService } from './auth-service.js';
import { registerLiveSignInsRoute } from './live-sign-ins-door.js';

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

  describe('the live sign-ins svc-trade reads', () => {
    // Catches: a signed-out sign-in still read as live, or a refreshed one read as ended, so its trading key is kept or taken wrongly.
    it('names each sign-in by its family until it signs out, through refreshes, to svc-trade alone', async () => {
      const app = Fastify();
      retainRawBody(app);
      const secret = 'a-live-sign-ins-read-internal-secret-32x';
      registerLiveSignInsRoute(app, { sql: db.sql, internalSecret: secret, bodyBind: 'require' });
      const read = (userId: string, service = 'svc-trade') =>
        app.inject({
          method: 'GET',
          url: IDENTITY_LIVE_SIGN_INS.path.replace(':userId', userId),
          headers: serviceAuthHeadersForBody(service, secret, ''),
        });
      const family = async (accessToken: string) => (await verifyAccessToken(accessToken, tokenConfig)).fam!;
      const { handle, session: laptop } = await register();
      const phone = await auth.login({ identifier: handle, password: PASSWORD });
      const [laptopSignIn, phoneSignIn] = [await family(laptop.accessToken), await family(phone.accessToken)];
      await auth.refresh(laptop.refreshToken);
      expect((await read(laptop.userId)).json()).toEqual({ userId: laptop.userId, signIns: [laptopSignIn, phoneSignIn].sort() });
      await auth.logout(phone.refreshToken);
      expect((await read(laptop.userId)).json()).toEqual({ userId: laptop.userId, signIns: [laptopSignIn] });
      expect((await read(laptop.userId, 'svc-pay')).statusCode).toBe(403);
      expect((await read('00000000-0000-4000-8000-000000000000')).statusCode).toBe(404);
      await app.close();
    });
  });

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

      await expect(caller.auth.subAccountSession({ subAccountId })).rejects.toMatchObject({
        code: 'UNAUTHORIZED',
        cause: { code: 'auth.session_invalid' },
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
      await expect(tipCaller.auth.subAccountSession({ subAccountId })).rejects.toMatchObject({
        code: 'UNAUTHORIZED',
        cause: { code: 'auth.session_invalid' },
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
        await expect(delegated.auth.logout({})).rejects.toMatchObject({
          code: 'FORBIDDEN',
          cause: { code: 'auth.person_session_required' },
        });
      }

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
