/**
 * R-auth leftover (PTX-M01-R05): API-key mint / exchange / assert must produce
 * a session-or-key stamp a caller can persist onto order/fill/ledger.
 * Unit helpers alone are not a door. Signed-out is attribution_missing, not empty.
 */
import { describe, expect, it, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { fastifyTRPCPlugin, type FastifyTRPCPluginOptions } from '@trpc/server/adapters/fastify';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, serviceAuthHeadersForBody, signPrincipalHeader } from '@intafaced/contracts';
import { AuthError, type AuthService } from './auth-service.js';
import { createApiKeyAttributionRouter } from '../api-key-attribution-router.js';
import { installApiKeyAttribution } from './four-eyes.js';

const EDGE_SECRET = 'identity-api-key-attribution-public-door-secret-32';
const INTERNAL_SECRET = 'identity-api-key-attribution-internal-secret-32';
const USER = '11111111-1111-4111-8111-111111111111';
const OTHER_USER = '22222222-2222-4222-8222-222222222222';
const SESSION = '44444444-4444-4444-8444-444444444444';
const KEY_ID = '55555555-5555-4555-8555-555555555555';
const OTHER_KEY_ID = '66666666-6666-4666-8666-666666666666';
const REVOKED_KEY_ID = '77777777-7777-4777-8777-777777777777';
const UNKNOWN_KEY_ID = '99999999-9999-4999-8999-999999999999';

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

function principal(scopes = ['identity:read', 'identity:write'], userId = USER): Principal {
  return {
    sub: userId,
    userId,
    sid: SESSION,
    scopes,
    tier: 'none',
    mfa: false,
    expiresAt: new Date(Date.now() + 60_000),
  } as Principal;
}

function signedHeaders(scopes?: string[], userId = USER): Record<string, string> {
  const raw = encodePrincipal(principal(scopes, userId));
  return {
    'x-intafaced-principal': raw,
    'x-intafaced-principal-sig': signPrincipalHeader(raw, EDGE_SECRET, 'DE'),
    'x-intafaced-region': 'DE',
  };
}

function mockAuth(): AuthService {
  const auth = {
    async withApiKeyAction(input: { proof?: unknown }, run: (scope: unknown) => Promise<unknown>) {
      if (!input.proof) throw new AuthError('A fresh confirmation is required. Confirm again.', 'auth.step_up_required');
      return run({ tx: {}, createApiKey: () => auth.createApiKey(), revokeApiKey: async () => true });
    },
    async createApiKey() {
      return { id: KEY_ID, key: 'ifc_live_attribution_key', prefix: 'ifc_live', mode: 'live' as const };
    },
    async exchangeApiKey() {
      return {
        accessToken: 'access-token-from-key',
        expiresAt: new Date('2026-09-04T12:00:00.000Z'),
        userId: USER,
        keyId: KEY_ID,
        scopes: ['trade:write'],
        mode: 'live' as const,
      };
    },
    async assertApiKeyLive(keyId: string) {
      return { id: keyId, userId: USER };
    },
  };
  installApiKeyAttribution(auth as unknown as AuthService);
  return auth as unknown as AuthService;
}

async function mountDoor(auth: AuthService): Promise<FastifyInstance> {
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

describe('API-key attribution public door (PTX-M01-R05)', () => {
  it('mint over the wire refuses order and copy-trading scopes, pointing to developerKeys.create', async () => {
    const app = await mountDoor(mockAuth());
    try {
      for (const scopes of [['trade:write'], ['copy:lead'], ['copy:follow']]) {
        const res = await app.inject({
          method: 'POST',
          url: '/trpc/attribution.mint',
          headers: signedHeaders(),
          payload: { name: 'desk', scopes, factorProof: { proofId: '88888888-8888-4888-8888-888888888888' } },
        });
        expect(res.statusCode, JSON.stringify(scopes)).toBe(400);
        const body = res.json() as WireBody;
        expect(body.error?.message).toMatch(/developerKeys\.create.*\[identity\.use_developer_keys_create\]/);
      }
    } finally {
      await app.close();
    }
  });
});

function multiKeyAuth() {
  const keys = new Map<string, { userId: string; revoked: boolean }>([
    [KEY_ID, { userId: USER, revoked: false }],
    [OTHER_KEY_ID, { userId: OTHER_USER, revoked: false }],
    [REVOKED_KEY_ID, { userId: OTHER_USER, revoked: true }],
  ]);
  const assertSpy = vi.fn(async (keyId: string) => {
    const row = keys.get(keyId);
    if (!row) throw new AuthError('API key not found', 'auth.api_key_denied');
    if (row.revoked) throw new AuthError('API key is revoked', 'auth.api_key_revoked');
    return { id: keyId, userId: row.userId };
  });
  const auth = mockAuth();
  auth.assertApiKeyLive = assertSpy;
  return { auth, assertSpy };
}

describe('attribution.assert access control (#12423)', () => {
  it('signed-out caller gets no userId and no live/revoked/unknown distinction', async () => {
    const { auth, assertSpy } = multiKeyAuth();
    const app = await mountDoor(auth);
    try {
      const answers = [];
      for (const keyId of [OTHER_KEY_ID, REVOKED_KEY_ID, UNKNOWN_KEY_ID]) {
        const res = await app.inject({
          method: 'POST',
          url: '/trpc/attribution.assert',
          payload: { keyId },
        });
        const body = res.json() as WireBody;
        expect(res.statusCode).toBe(401);
        expect(body.error?.data?.code).toBe('UNAUTHORIZED');
        expect(JSON.stringify(body)).not.toContain(OTHER_USER);
        expect(JSON.stringify(body)).not.toContain(USER);
        answers.push({ status: res.statusCode, code: body.error?.data?.code, message: body.error?.message });
      }
      for (const answer of answers.slice(1)) {
        expect(answer).toEqual(answers[0]);
      }
      expect(assertSpy).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });

  it('another signed-in user gets the same not-found for someone else’s key, a revoked key and an unknown key', async () => {
    const { auth } = multiKeyAuth();
    const app = await mountDoor(auth);
    try {
      const answers = [];
      for (const payload of [
        { keyId: OTHER_KEY_ID },
        { sessionId: SESSION, keyId: OTHER_KEY_ID },
        { keyId: REVOKED_KEY_ID },
        { keyId: UNKNOWN_KEY_ID },
      ]) {
        const res = await app.inject({
          method: 'POST',
          url: '/trpc/attribution.assert',
          headers: signedHeaders(undefined, USER),
          payload,
        });
        const body = res.json() as WireBody;
        expect(res.statusCode).toBe(404);
        expect(body.error?.data?.code).toBe('NOT_FOUND');
        expect(body.error?.message).toBe('API key not found');
        expect(JSON.stringify(body)).not.toContain(OTHER_USER);
        answers.push({
          status: res.statusCode,
          code: body.error?.data?.code,
          intafacedCode: (body.error?.data as { intafacedCode?: string } | undefined)?.intafacedCode,
          message: body.error?.message,
        });
      }
      for (const answer of answers.slice(1)) {
        expect(answer).toEqual(answers[0]);
      }
    } finally {
      await app.close();
    }
  });

  it('signed-in caller without identity:read is refused before reading any key', async () => {
    const { auth, assertSpy } = multiKeyAuth();
    const app = await mountDoor(auth);
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/trpc/attribution.assert',
        headers: signedHeaders([], USER),
        payload: { keyId: KEY_ID },
      });
      const body = res.json() as WireBody;
      expect(res.statusCode).toBe(403);
      expect(body.error?.data?.code).toBe('FORBIDDEN');
      expect(assertSpy).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });

  it('the key owner gets their own live key stamp and not-found for unknown or revoked', async () => {
    const { auth } = multiKeyAuth();
    const app = await mountDoor(auth);
    try {
      const own = await app.inject({
        method: 'POST',
        url: '/trpc/attribution.assert',
        headers: signedHeaders(undefined, USER),
        payload: { keyId: KEY_ID },
      });
      expect(own.statusCode).toBe(200);
      expect(unwrapData(own.json() as WireBody)).toMatchObject({
        id: KEY_ID,
        userId: USER,
        attribution: { order: { apiKeyId: KEY_ID }, fill: { apiKeyId: KEY_ID }, ledger: { apiKeyId: KEY_ID } },
      });

      const revoked = await app.inject({
        method: 'POST',
        url: '/trpc/attribution.assert',
        headers: signedHeaders(undefined, OTHER_USER),
        payload: { keyId: REVOKED_KEY_ID },
      });
      const unknown = await app.inject({
        method: 'POST',
        url: '/trpc/attribution.assert',
        headers: signedHeaders(undefined, OTHER_USER),
        payload: { keyId: UNKNOWN_KEY_ID },
      });
      expect(revoked.statusCode).toBe(404);
      expect(unknown.statusCode).toBe(404);
      expect((revoked.json() as WireBody).error?.message).toBe((unknown.json() as WireBody).error?.message);
    } finally {
      await app.close();
    }
  });

  it('a verified service caller gets a live key stamp and the same not-found for revoked or unknown; a forged service header is 401', async () => {
    const { auth, assertSpy } = multiKeyAuth();
    const app = await mountDoor(auth);
    try {
      const liveBody = JSON.stringify({ keyId: OTHER_KEY_ID });
      const liveRes = await app.inject({
        method: 'POST',
        url: '/trpc/attribution.assert',
        headers: { 'content-type': 'application/json', ...serviceAuthHeadersForBody('svc-trade', INTERNAL_SECRET, liveBody) },
        payload: liveBody,
      });
      expect(liveRes.statusCode).toBe(200);
      expect(unwrapData(liveRes.json() as WireBody)).toMatchObject({
        id: OTHER_KEY_ID,
        userId: OTHER_USER,
        attribution: { order: { apiKeyId: OTHER_KEY_ID } },
      });

      const revokedBody = JSON.stringify({ keyId: REVOKED_KEY_ID });
      const revokedRes = await app.inject({
        method: 'POST',
        url: '/trpc/attribution.assert',
        headers: { 'content-type': 'application/json', ...serviceAuthHeadersForBody('svc-trade', INTERNAL_SECRET, revokedBody) },
        payload: revokedBody,
      });
      const unknownBody = JSON.stringify({ keyId: UNKNOWN_KEY_ID });
      const unknownRes = await app.inject({
        method: 'POST',
        url: '/trpc/attribution.assert',
        headers: { 'content-type': 'application/json', ...serviceAuthHeadersForBody('svc-trade', INTERNAL_SECRET, unknownBody) },
        payload: unknownBody,
      });
      expect(revokedRes.statusCode).toBe(404);
      expect(unknownRes.statusCode).toBe(404);
      expect((revokedRes.json() as WireBody).error?.message).toBe('API key not found');
      expect((unknownRes.json() as WireBody).error?.message).toBe('API key not found');

      assertSpy.mockClear();
      const forgedRes = await app.inject({
        method: 'POST',
        url: '/trpc/attribution.assert',
        headers: {
          'content-type': 'application/json',
          ...serviceAuthHeadersForBody('svc-trade', 'wrong-secret-for-forged-service-header-32', liveBody),
        },
        payload: liveBody,
      });
      expect(forgedRes.statusCode).toBe(401);
      expect(assertSpy).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });
});
