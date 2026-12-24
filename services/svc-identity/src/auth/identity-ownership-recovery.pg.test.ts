import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { serviceAuthHeadersForBody } from '@intafaced/contracts/service-auth';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { partial } from '@intafaced/service-kit/testing';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { RankService } from '../rank/rank-service.js';
import {
  NAVIGATOR_SESSION_PATH,
  NAVIGATOR_SESSION_PUBLISH_PATH,
  NAVIGATOR_SESSION_REFRESH_PATH,
  registerNavigatorSessionRoutes,
} from '../agents/navigator-session-routes.js';
import { createNavigatorSessionStore, NavigatorSessionPublishError } from '../agents/navigator-session-store.js';
import { AuthService } from './auth-service.js';
import { assertApiKeyAccount, bindApiKeyAccount, installApiKeyAccountExchange, requestAccountAls } from './bind-api-key-account.js';
import { PlaceDoor } from './place-door.js';

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzleDir, f), 'utf8'));

const INTERNAL_SECRET = 'identity-ownership-recovery-internal-secret-32';

const tokenConfig = {
  secret: 'an-identity-ownership-recovery-signing-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
  refreshTtlSeconds: 2_592_000,
};

const available = await postgresAvailable(URL);

if (!available) {
  describe.skip('identity account, key and session ownership recovery (#4543) (Postgres unavailable)', () => {
    it('skipped', () => undefined);
  });
} else {
  const db: TestDb = await createTestDb({
    service: 'identity',
    url: URL,
    migrations: migrations.map((body) => (schema: string) => rewriteSchemaSql(body, 'identity', schema)),
  });
  const bus = new MemoryEventBus('svc-identity');
  const rank = new RankService(db.sql, bus);
  const door = new PlaceDoor(db.sql);
  await rank.seedTiers();

  function makeAuth(): AuthService {
    const auth = new AuthService(db.sql, bus, rank, tokenConfig, undefined, undefined, undefined, undefined, 25);
    installApiKeyAccountExchange(auth, db.sql);
    return auth;
  }

  let counter = 0;
  const unique = () => `rec${process.pid}${++counter}`;
  const register = (auth: AuthService) => {
    const handle = unique();
    return auth.register({ handle, email: `${handle}@example.com`, password: 'correct horse battery staple', region: 'DE' });
  };

  beforeEach(async () => {
    bus.reset();
    await db.truncateAll();
    await rank.seedTiers();
  });

  afterAll(async () => {
    await db.drop();
  });

  describe('API-key sub-account ownership and concurrent bind/revoke (#4543)', () => {
    it('refuses assertApiKeyAccount and exchangeApiKey for a key bound to a revoked sub-account', async () => {
      const auth = makeAuth();
      const session = await register(auth);
      const sub = await auth.createSubAccount(session.userId, 'mm', 'bot');
      const created = await auth.createApiKey({
        userId: session.userId,
        name: 'bound-key',
        scopes: ['trade:read'],
        grantorScopes: ['trade:read'],
      });
      await bindApiKeyAccount(db.sql, session.userId, created.id, sub.id);
      await expect(assertApiKeyAccount(db.sql, session.userId, created.id, sub.id)).resolves.toEqual({
        id: created.id,
        accountId: sub.id,
      });
      await expect(requestAccountAls.run(sub.id, () => auth.exchangeApiKey(created.key))).resolves.toMatchObject({
        keyId: created.id,
        userId: session.userId,
      });

      await auth.revokeSubAccount(session.userId, sub.id);

      await expect(assertApiKeyAccount(db.sql, session.userId, created.id, sub.id)).rejects.toMatchObject({
        code: 'auth.account_revoked',
      });
      await expect(requestAccountAls.run(sub.id, () => auth.exchangeApiKey(created.key))).rejects.toMatchObject({
        code: 'auth.api_key_revoked',
      });
      await expect(door.getApiKeyOwnership(created.id)).resolves.toMatchObject({
        id: created.id,
        revoked: true,
      });
    });

    it('refuses assertApiKeyAccount and exchangeApiKey for a key pointing to a foreign sub-account', async () => {
      const auth = makeAuth();
      const alice = await register(auth);
      const bob = await register(auth);
      const bobSub = await auth.createSubAccount(bob.userId, 'bob-sub', 'bot');
      const aliceKey = await auth.createApiKey({
        userId: alice.userId,
        name: 'alice-key',
        scopes: ['trade:read'],
        grantorScopes: ['trade:read'],
      });

      await db.sql`UPDATE api_keys SET account_id = ${bobSub.id} WHERE id = ${aliceKey.id}`;

      await expect(assertApiKeyAccount(db.sql, alice.userId, aliceKey.id, bobSub.id)).rejects.toMatchObject({
        code: 'auth.account_denied',
      });
      await expect(requestAccountAls.run(bobSub.id, () => auth.exchangeApiKey(aliceKey.key))).rejects.toMatchObject({
        code: 'auth.api_key_revoked',
      });
    });

    it('concurrent bindApiKeyAccount and sub-account revocation never leaves a usable stale binding', async () => {
      const auth = makeAuth();
      const session = await register(auth);
      const sub = await auth.createSubAccount(session.userId, 'race-sub', 'bot');
      const key = await auth.createApiKey({
        userId: session.userId,
        name: 'race-key',
        scopes: ['trade:read'],
        grantorScopes: ['trade:read'],
      });

      let releaseRevoke!: () => void;
      const revokeLocked = new Promise<void>((resolve) => {
        releaseRevoke = resolve;
      });
      let lockAcquired!: () => void;
      const lockReady = new Promise<void>((resolve) => {
        lockAcquired = resolve;
      });

      const revokeTx = db.sql.begin(async (tx) => {
        await tx`UPDATE sub_accounts SET revoked = true WHERE id = ${sub.id} AND parent_user_id = ${session.userId}`;
        lockAcquired();
        await revokeLocked;
      });

      await lockReady;
      const bindAttempt = bindApiKeyAccount(db.sql, session.userId, key.id, sub.id);
      const bindRefused = expect(bindAttempt).rejects.toMatchObject({ code: 'auth.account_revoked' });
      for (let i = 0; i < 5; i += 1) {
        await db.sql`SELECT 1`;
      }
      releaseRevoke();
      await revokeTx;

      await bindRefused;

      const rows = await db.sql<Array<{ account_id: string | null }>>`SELECT account_id FROM api_keys WHERE id = ${key.id}`;
      expect(rows[0]?.account_id).toBeNull();
      await expect(assertApiKeyAccount(db.sql, session.userId, key.id, sub.id)).rejects.toMatchObject({
        code: 'auth.account_mismatch',
      });

      const sub2 = await auth.createSubAccount(session.userId, 'race-sub-2', 'bot');
      await bindApiKeyAccount(db.sql, session.userId, key.id, sub2.id);
      await auth.revokeSubAccount(session.userId, sub2.id);
      await expect(assertApiKeyAccount(db.sql, session.userId, key.id, sub2.id)).rejects.toMatchObject({
        code: 'auth.account_revoked',
      });
      await expect(requestAccountAls.run(sub2.id, () => auth.exchangeApiKey(key.key))).rejects.toMatchObject({
        code: 'auth.api_key_revoked',
      });
    });
  });

  describe('PlaceDoor session expiry (#4543)', () => {
    it('PlaceDoor.getSessionOwnership reports expired sessions as revoked: true', async () => {
      const auth = makeAuth();
      const session = await register(auth);
      await expect(door.getSessionOwnership(session.sessionId)).resolves.toEqual({
        id: session.sessionId,
        userId: session.userId,
        revoked: false,
      });
      await db.sql`UPDATE sessions SET expires_at = now() - interval '1 minute' WHERE id = ${session.sessionId}`;
      await expect(door.getSessionOwnership(session.sessionId)).resolves.toEqual({
        id: session.sessionId,
        userId: session.userId,
        revoked: true,
      });
    });
  });

  describe('navigator session error controls (#4543)', () => {
    it('query failures reject without converting unknown database outcomes into missing authority', async () => {
      const dbError = new Error('database connection lost');
      const brokenSql = partial<typeof db.sql>({
        begin: async () => {
          throw dbError;
        },
      });
      const store = createNavigatorSessionStore(brokenSql);

      await expect(store.readSession(randomUUID())).rejects.toThrow('database connection lost');
      await expect(store.publishSession({ sessionId: randomUUID(), userId: randomUUID(), status: 'open' })).rejects.toSatisfy(
        (err: unknown) => err === dbError && !(err instanceof NavigatorSessionPublishError),
      );
      await expect(store.refreshFromAuthSessions()).rejects.toThrow('database connection lost');

      const app = Fastify({ logger: false });
      registerNavigatorSessionRoutes(app, { internalSecret: INTERNAL_SECRET, store, bodyBind: 'require' });
      await app.ready();
      try {
        const getRes = await app.inject({
          method: 'GET',
          url: `${NAVIGATOR_SESSION_PATH}/${randomUUID()}`,
          headers: serviceAuthHeadersForBody('svc-agents', INTERNAL_SECRET, ''),
        });
        expect(getRes.statusCode).toBe(500);
        expect(getRes.json()).not.toMatchObject({ reason: 'no_live_session_store' });

        const pubBody = JSON.stringify({ sessionId: randomUUID(), userId: randomUUID(), status: 'open' });
        const pubRes = await app.inject({
          method: 'POST',
          url: NAVIGATOR_SESSION_PUBLISH_PATH,
          headers: { ...serviceAuthHeadersForBody('svc-agents', INTERNAL_SECRET, pubBody), 'content-type': 'application/json' },
          payload: pubBody,
        });
        expect(pubRes.statusCode).toBe(500);
        expect(pubRes.json()).not.toMatchObject({ reason: 'session_authority_denied' });

        const refRes = await app.inject({
          method: 'POST',
          url: NAVIGATOR_SESSION_REFRESH_PATH,
          headers: serviceAuthHeadersForBody('svc-agents', INTERNAL_SECRET, ''),
        });
        expect(refRes.statusCode).toBe(500);
        expect(refRes.json()).not.toMatchObject({ reason: 'no_live_session_store' });
      } finally {
        await app.close();
      }
    });
  });
}
