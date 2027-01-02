import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { retainRawBody } from '@intafaced/contracts/raw-body';
import { serviceAuthHeadersForBody } from '@intafaced/contracts/service-auth';
import { IDENTITY_LIVE_SIGN_INS } from '@intafaced/contracts/identity-live-sign-ins-procedures';
import { issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { createNavigatorSessionStore } from '../agents/navigator-session-store.js';
import { lockFounderControls } from '../controls/founder-control-lock.js';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { RankService } from '../rank/rank-service.js';
import { createIdentityRouter } from '../router.js';
import { AuthService } from './auth-service.js';
import { PlaceDoor } from './place-door.js';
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
  const door = new PlaceDoor(db.sql);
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
      const both = (await read(laptop.userId)).json<{ usedAt: Record<string, string> }>();
      expect(both).toMatchObject({ userId: laptop.userId, signIns: [laptopSignIn, phoneSignIn].sort() });
      // The laptop signed in first and was used last.
      expect(Date.parse(both.usedAt[laptopSignIn]!)).toBeGreaterThan(Date.parse(both.usedAt[phoneSignIn]!));
      await auth.logout(phone.refreshToken);
      expect((await read(laptop.userId)).json()).toEqual({
        userId: laptop.userId,
        signIns: [laptopSignIn],
        usedAt: { [laptopSignIn]: both.usedAt[laptopSignIn] },
        takenBackAt: null,
        frozen: false,
      });
      expect((await read(laptop.userId, 'svc-pay')).statusCode).toBe(403);
      expect((await read('00000000-0000-4000-8000-000000000000')).statusCode).toBe(404);
      await app.close();
    });
  });

  describe('a refresh and the lock of the founder controls', () => {
    // Catches: every opening of the app waiting for one lock that all accounts share, or an ended session still read as open meanwhile.
    it('is answered while somebody holds that lock, and the session it ended is closed at once', async () => {
      const { session: before } = await register();
      let release!: () => void;
      let held!: () => void;
      const holds = new Promise<void>((resolve) => (held = resolve));
      const holding = db.sql.begin(async (tx) => {
        await lockFounderControls(tx);
        held();
        await new Promise<void>((resolve) => (release = resolve));
      });
      await holds;
      // the old way never comes past this line
      const after = await auth.refresh(before.refreshToken);
      release();
      await holding;
      await expect(navigatorStore.readSession(before.sessionId)).resolves.toMatchObject({ status: 'closed' });
      await expect(navigatorStore.readSession(after.sessionId)).resolves.toMatchObject({ status: 'open' });
      const noted = () => db.sql<Array<{ session_id: string; status: string }>>`
        SELECT session_id, status FROM navigator_session_projections WHERE user_id = ${before.userId} ORDER BY status`;
      await expect
        .poll(async () => (await noted()).map((row) => [row.session_id, row.status]), { timeout: 3_000 })
        .toContainEqual([after.sessionId, 'open']);
      expect((await noted()).find((row) => row.session_id === before.sessionId)?.status).not.toBe('open');
    });
  });

  describe('auth.logout with access token only', () => {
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
      await expect(door.getSessionOwnership(s2.sessionId)).resolves.toMatchObject({ revoked: true });
      await expect(auth.refresh(s2.refreshToken)).rejects.toMatchObject({ code: 'auth.session_invalid' });
      await expect(navigatorStore.readSession(s2.sessionId)).resolves.toMatchObject({ status: 'closed' });

      const { session: t0 } = await register();
      const t1 = await auth.refresh(t0.refreshToken);
      const tipWithBogus = await callerFor(t1.accessToken);
      await expect(tipWithBogus.auth.logout({ refreshToken: 'not-a-real-refresh-token' })).resolves.toEqual({ ok: true });
      await expect(door.getSessionOwnership(t1.sessionId)).resolves.toMatchObject({ revoked: true });
      await expect(auth.refresh(t1.refreshToken)).rejects.toMatchObject({ code: 'auth.session_invalid' });
      await expect(auth.refresh(t0.refreshToken)).rejects.toMatchObject({ code: 'auth.session_reused' });
    });

    // Catches: something that was handed out for a sign-in and goes on working after it ended, or that stops when its tokens are renewed.
    it('knows a sign-in by any of its sessions: open through every renewal, and over after signing out, there or everywhere', async () => {
      const { session: s0 } = await register();
      const s1 = await auth.refresh(s0.refreshToken);
      const open = { userId: s0.userId, isOpen: true };
      const [first, second] = [await door.signInOf(s0.sessionId), await door.signInOf(s1.sessionId)];
      expect(first).toMatchObject(open);
      expect(second).toEqual(first);
      expect(Math.abs(Date.now() - Date.parse(first?.since ?? ''))).toBeLessThan(60_000);
      const { session: other } = await register();
      await auth.logout(s1.refreshToken);
      for (const one of [s0, s1]) expect(await door.signInOf(one.sessionId)).toMatchObject({ ...open, isOpen: false });
      expect(await door.signInOf(other.sessionId)).toMatchObject({ userId: other.userId, isOpen: true });
      await auth.logoutAll(other.userId);
      expect(await door.signInOf(other.sessionId)).toMatchObject({ isOpen: false });
      expect(await door.signInOf(randomUUID())).toBeNull();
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

      await expect(door.getSessionOwnership(owner.sessionId)).resolves.toEqual({
        id: owner.sessionId,
        userId: owner.userId,
        revoked: false,
      });
      await expect(ownerCaller.auth.subAccountSession({ subAccountId })).resolves.toMatchObject({
        userId: owner.userId,
        subAccountId,
      });
      await expect(auth.refresh(owner.refreshToken)).resolves.toMatchObject({ userId: owner.userId });
    });
  });
}
