import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import { fastifyTRPCPlugin, type FastifyTRPCPluginOptions } from '@trpc/server/adapters/fastify';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { issueAccessToken, verifyAccessToken, type Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, serviceAuthHeadersForBody, signPrincipalHeader } from '@intafaced/contracts';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { partial } from '@intafaced/service-kit/testing';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { RankService } from '../rank/rank-service.js';
import { createApiKeyAttributionRouter } from '../api-key-attribution-router.js';
import { createApiKeyIpRouter } from '../api-key-ip-router.js';
import { createApiKeyOriginRouter } from '../api-key-origin-router.js';
import { createApiKeyProductRouter } from '../api-key-product-router.js';
import {
  NAVIGATOR_SESSION_PATH,
  NAVIGATOR_SESSION_PUBLISH_PATH,
  NAVIGATOR_SESSION_REFRESH_PATH,
  registerNavigatorSessionRoutes,
} from '../agents/navigator-session-routes.js';
import { createNavigatorSessionStore, NavigatorSessionPublishError } from '../agents/navigator-session-store.js';
import type { ApiKeyFactorGate } from './api-key-fresh-factor.js';
import { AuthService } from './auth-service.js';
import { bindApiKeyIpAllowlist } from './auth-service-ip.js';
import { bindApiKeyOriginAllowlist } from './auth-service-origin.js';
import { bindApiKeyProductScope } from './auth-service-product.js';
import { assertApiKeyAccount, bindApiKeyAccount, installApiKeyAccountExchange, requestAccountAls } from './bind-api-key-account.js';
import type { ApiKeyMinter } from './mint-api-key-ip.js';
import { PlaceDoor } from './place-door.js';
import { unbindApiKeyIpAllowlist } from './unbind-api-key-ip.js';
import { unbindApiKeyOriginAllowlist } from './unbind-api-key-origin.js';
import { unbindApiKeyProductScope } from './unbind-api-key-product.js';

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzleDir, f), 'utf8'));

const EDGE_SECRET = 'identity-ownership-recovery-edge-secret-32';
const INTERNAL_SECRET = 'identity-ownership-recovery-internal-secret-32';

const tokenConfig = {
  secret: 'an-identity-ownership-recovery-signing-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
  refreshTtlSeconds: 2_592_000,
};

type WireBody = {
  result?: { data?: unknown };
  error?: { message?: string; data?: { code?: string; httpStatus?: number } };
};

function unwrapData(body: WireBody): unknown {
  const data = body.result?.data;
  if (data && typeof data === 'object' && 'json' in (data as Record<string, unknown>)) {
    return (data as { json: unknown }).json;
  }
  return data;
}

function signedHeaders(userId: string, sessionId: string, scopes = ['identity:read', 'identity:write']): Record<string, string> {
  const principal: Principal = {
    sub: userId,
    userId,
    sid: sessionId,
    scopes,
    tier: 'none',
    mfa: false,
    expiresAt: new Date(Date.now() + 60_000),
  };
  const raw = encodePrincipal(principal);
  return {
    'x-intafaced-principal': raw,
    'x-intafaced-principal-sig': signPrincipalHeader(raw, EDGE_SECRET, 'DE'),
    'x-intafaced-region': 'DE',
  };
}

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

      // Simulate a stale/corrupted foreign account_id binding directly in storage.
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

      // Hold a row lock on the sub-account in an open transaction that revokes it, while bindApiKeyAccount races in.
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
      // Attach the rejection handler immediately so a refusal landing before revokeTx resolves is never unhandled.
      const bindAttempt = bindApiKeyAccount(db.sql, session.userId, key.id, sub.id);
      const bindRefused = expect(bindAttempt).rejects.toMatchObject({ code: 'auth.account_revoked' });
      // Let bindAttempt reach the sub_accounts lock while the revoke transaction is still open.
      for (let i = 0; i < 5; i += 1) {
        await db.sql`SELECT 1`;
      }
      releaseRevoke();
      await revokeTx;

      // With row-locking inside a transaction, bind waits for the revoke commit and refuses with auth.account_revoked.
      await bindRefused;

      const rows = await db.sql<Array<{ account_id: string | null }>>`SELECT account_id FROM api_keys WHERE id = ${key.id}`;
      expect(rows[0]?.account_id).toBeNull();
      await expect(assertApiKeyAccount(db.sql, session.userId, key.id, sub.id)).rejects.toMatchObject({
        code: 'auth.account_mismatch',
      });

      // Reverse order: if bind commits first and revoke commits right after, the stale binding is immediately unusable.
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

  describe('native concurrent IP/origin/product unbind and delegate restriction guards (#4543)', () => {
    it('concurrent unbindApiKeyIpAllowlist calls preserve both removals', async () => {
      const auth = makeAuth();
      const session = await register(auth);
      const created = await auth.createApiKey({
        userId: session.userId,
        name: 'ip-race',
        scopes: ['trade:read'],
        grantorScopes: ['trade:read'],
      });
      await bindApiKeyIpAllowlist(db.sql, session.userId, created.id, ['203.0.113.1', '203.0.113.2', '203.0.113.3']);

      // Run multiple concurrent pairs to prove no lost update occurs under contention.
      for (let i = 0; i < 5; i += 1) {
        await bindApiKeyIpAllowlist(db.sql, session.userId, created.id, ['203.0.113.1', '203.0.113.2', '203.0.113.3']);
        await Promise.all([
          unbindApiKeyIpAllowlist(db.sql, session.userId, created.id, '203.0.113.1'),
          unbindApiKeyIpAllowlist(db.sql, session.userId, created.id, '203.0.113.2'),
        ]);
        const [row] = await db.sql<Array<{ ip_allowlist: string[] }>>`SELECT ip_allowlist FROM api_keys WHERE id = ${created.id}`;
        expect(row?.ip_allowlist).toEqual(['203.0.113.3']);
      }
    });

    it('concurrent unbindApiKeyOriginAllowlist calls preserve both removals', async () => {
      const auth = makeAuth();
      const session = await register(auth);
      const created = await auth.createApiKey({
        userId: session.userId,
        name: 'origin-race',
        scopes: ['trade:read'],
        grantorScopes: ['trade:read'],
      });

      for (let i = 0; i < 5; i += 1) {
        await bindApiKeyOriginAllowlist(db.sql, session.userId, created.id, ['a.example.com', 'b.example.com', 'keep.example.com']);
        await Promise.all([
          unbindApiKeyOriginAllowlist(db.sql, session.userId, created.id, 'a.example.com'),
          unbindApiKeyOriginAllowlist(db.sql, session.userId, created.id, 'b.example.com'),
        ]);
        const [row] = await db.sql<Array<{ domain_whitelist: string[] }>>`
          SELECT domain_whitelist FROM api_keys WHERE id = ${created.id}
        `;
        expect(row?.domain_whitelist).toEqual(['keep.example.com']);
      }
    });

    it('concurrent unbindApiKeyProductScope calls preserve both removals and refuse a concurrently revoked key', async () => {
      const auth = makeAuth();
      const session = await register(auth);
      const created = await auth.createApiKey({
        userId: session.userId,
        name: 'product-race',
        scopes: ['trade:read'],
        grantorScopes: ['trade:read', 'p2p:read', 'pay:read'],
      });

      for (let i = 0; i < 5; i += 1) {
        await bindApiKeyProductScope(db.sql, session.userId, created.id, ['trade', 'p2p', 'pay'], ['trade:read', 'p2p:read', 'pay:read']);
        await Promise.all([
          unbindApiKeyProductScope(db.sql, session.userId, created.id, 'p2p'),
          unbindApiKeyProductScope(db.sql, session.userId, created.id, 'pay'),
        ]);
        const [row] = await db.sql<Array<{ product_scopes: string[] }>>`
          SELECT product_scopes FROM api_keys WHERE id = ${created.id}
        `;
        expect(row?.product_scopes).toEqual(['trade']);
      }

      // Concurrent key revoke while unbind races in must refuse with auth.not_found.
      await bindApiKeyProductScope(db.sql, session.userId, created.id, ['trade', 'p2p'], ['trade:read', 'p2p:read']);
      let releaseRevoke!: () => void;
      const revokeGate = new Promise<void>((resolve) => {
        releaseRevoke = resolve;
      });
      let revokeLocked!: () => void;
      const locked = new Promise<void>((resolve) => {
        revokeLocked = resolve;
      });
      const revokeTx = db.sql.begin(async (tx) => {
        await tx`UPDATE api_keys SET revoked = true, revoked_at = now(), revoked_cause = 'owner' WHERE id = ${created.id}`;
        revokeLocked();
        await revokeGate;
      });
      await locked;
      // Attach the rejection handler immediately so a refusal landing before revokeTx resolves is never unhandled.
      const unbindAttempt = unbindApiKeyProductScope(db.sql, session.userId, created.id, 'p2p');
      const unbindRefused = expect(unbindAttempt).rejects.toMatchObject({ code: 'auth.not_found' });
      for (let i = 0; i < 5; i += 1) {
        await db.sql`SELECT 1`;
      }
      releaseRevoke();
      await revokeTx;
      await unbindRefused;
    });

    it('key delegates cannot broaden IP, origin, or product restrictions', async () => {
      const userId = randomUUID();
      const keyId = randomUUID();
      const { token } = await issueAccessToken(
        { userId, sessionId: randomUUID(), scopes: ['identity:write'], apiKeyId: keyId },
        tokenConfig,
      );
      const context = {
        principal: await verifyAccessToken(token, tokenConfig),
        service: null,
        region: 'DE',
        requestId: 'delegate-broaden',
      };
      const fakeMinter = {} as ApiKeyMinter & { exchangeApiKey: never };
      const fakeGate = {} as ApiKeyFactorGate;

      await expect(
        createApiKeyIpRouter(db.sql, fakeMinter, fakeGate)
          .createCaller(context)
          .bindApiKeyIpAllowlist({ keyId, ips: ['203.0.113.10'] }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN', cause: { code: 'auth.delegate_cannot_grant' } });
      await expect(
        createApiKeyOriginRouter(db.sql, fakeMinter, fakeGate)
          .createCaller(context)
          .bindApiKeyOriginAllowlist({ keyId, origins: ['app.example.com'] }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN', cause: { code: 'auth.delegate_cannot_grant' } });
      await expect(
        createApiKeyProductRouter(db.sql, fakeMinter, fakeGate)
          .createCaller(context)
          .bindApiKeyProductScope({ keyId, products: ['trade'] }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN', cause: { code: 'auth.delegate_cannot_grant' } });
      await expect(
        createApiKeyProductRouter(db.sql, fakeMinter, fakeGate).createCaller(context).unbindApiKeyProductScope({ keyId, product: 'trade' }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN', cause: { code: 'auth.delegate_cannot_grant' } });
    });
  });

  describe('mounted attribution session ownership, expiry, active user state and PlaceDoor expiry (#4543)', () => {
    async function mountAttribution(auth: AuthService) {
      const router = createApiKeyAttributionRouter(auth);
      const app = Fastify({ logger: false });
      const edgeContext = createEdgeContext({
        secret: EDGE_SECRET,
        serviceName: 'svc-identity',
        internalSecret: INTERNAL_SECRET,
        bodyBindMode: 'require',
      });
      await app.register(fastifyTRPCPlugin, {
        prefix: '/trpc',
        trpcOptions: {
          router,
          createContext: ({ req }) => edgeContext(req),
        } satisfies FastifyTRPCPluginOptions<typeof router>['trpcOptions'],
      });
      await app.ready();
      return app;
    }

    it('attribution.assert verifies durable session owner, expiry and active user state instead of echoing client sessionId', async () => {
      const auth = makeAuth();
      const alice = await register(auth);
      const bob = await register(auth);
      const app = await mountAttribution(auth);
      try {
        // 1. Live session returns durable owner userId (never null).
        const liveRes = await app.inject({
          method: 'POST',
          url: '/trpc/attribution.assert',
          headers: signedHeaders(alice.userId, alice.sessionId),
          payload: { sessionId: alice.sessionId },
        });
        expect(liveRes.statusCode).toBe(200);
        expect(unwrapData(liveRes.json() as WireBody)).toEqual({
          id: alice.sessionId,
          userId: alice.userId,
          attribution: {
            order: { sessionId: alice.sessionId, apiKeyId: null },
            fill: { sessionId: alice.sessionId, apiKeyId: null },
            ledger: { sessionId: alice.sessionId, apiKeyId: null },
          },
        });

        // 2. Fabricated / unknown sessionId refuses (never echoed back as valid).
        const unknownRes = await app.inject({
          method: 'POST',
          url: '/trpc/attribution.assert',
          headers: signedHeaders(alice.userId, alice.sessionId),
          payload: { sessionId: randomUUID() },
        });
        expect(unknownRes.statusCode).toBe(404);

        // 3. Another user's live sessionId refuses for a principal caller.
        const foreignRes = await app.inject({
          method: 'POST',
          url: '/trpc/attribution.assert',
          headers: signedHeaders(alice.userId, alice.sessionId),
          payload: { sessionId: bob.sessionId },
        });
        expect(foreignRes.statusCode).toBe(404);

        // 4. Live key paired with a foreign/fabricated sessionId refuses (never stamps unverified sessionId).
        const aliceKey = await auth.createApiKey({
          userId: alice.userId,
          name: 'attr-key',
          scopes: ['trade:read'],
          grantorScopes: ['trade:read'],
        });
        const mixedRes = await app.inject({
          method: 'POST',
          url: '/trpc/attribution.assert',
          headers: signedHeaders(alice.userId, alice.sessionId),
          payload: { keyId: aliceKey.id, sessionId: bob.sessionId },
        });
        expect(mixedRes.statusCode).toBe(404);

        // 5. Verified service caller gets durable session owner for a live session.
        const svcBody = JSON.stringify({ sessionId: bob.sessionId });
        const svcLive = await app.inject({
          method: 'POST',
          url: '/trpc/attribution.assert',
          headers: { 'content-type': 'application/json', ...serviceAuthHeadersForBody('svc-trade', INTERNAL_SECRET, svcBody) },
          payload: svcBody,
        });
        expect(svcLive.statusCode).toBe(200);
        expect(unwrapData(svcLive.json() as WireBody)).toMatchObject({
          id: bob.sessionId,
          userId: bob.userId,
        });

        // 6. Expired session refuses for both owner and service caller.
        await db.sql`UPDATE sessions SET expires_at = now() - interval '1 minute' WHERE id = ${bob.sessionId}`;
        const expiredRes = await app.inject({
          method: 'POST',
          url: '/trpc/attribution.assert',
          headers: { 'content-type': 'application/json', ...serviceAuthHeadersForBody('svc-trade', INTERNAL_SECRET, svcBody) },
          payload: svcBody,
        });
        expect(expiredRes.statusCode).toBe(404);

        // 7. Frozen user refuses even if the session row itself is unrevoked and unexpired.
        await db.sql`UPDATE users SET status = 'frozen' WHERE id = ${alice.userId}`;
        const frozenRes = await app.inject({
          method: 'POST',
          url: '/trpc/attribution.assert',
          headers: signedHeaders(alice.userId, alice.sessionId),
          payload: { sessionId: alice.sessionId },
        });
        expect(frozenRes.statusCode).toBe(404);

        // 8. Revoked session refuses.
        const carol = await register(auth);
        await auth.logout(carol.refreshToken);
        const revokedRes = await app.inject({
          method: 'POST',
          url: '/trpc/attribution.assert',
          headers: signedHeaders(carol.userId, carol.sessionId),
          payload: { sessionId: carol.sessionId },
        });
        expect(revokedRes.statusCode).toBe(404);
      } finally {
        await app.close();
      }
    });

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

      // Mounted HTTP routes must surface 500 instead of fabricating 503 no_live_session_store or 409 session_authority_denied.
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
