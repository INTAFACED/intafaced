import { generateKeyPairSync } from 'node:crypto';
import http from 'node:http';
import Fastify from 'fastify';
import { describe, expect, it, afterEach, beforeEach, vi } from 'vitest';
import { z } from 'zod';
import { createServiceSigner, createServiceVerifier } from '@intafaced/contracts/service-keys';
import { KYC_CAPABILITIES, type KycCapabilityState } from '@intafaced/contracts/identity-kyc-capabilities';
import { currentAuthorityResultSchema } from '@intafaced/contracts/account-controls';
import { serviceAuthHeadersForBody } from '@intafaced/contracts/service-auth';
import type { CurrentAuthorityInput, CurrentAuthorityResult, Keyring, ServiceName } from '@intafaced/contracts';
import { parseKycCapabilitiesByLevel } from '../kyc/capabilities.js';
import { createHotDoorsHttpInterceptor } from './hot-doors-http.js';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const USER = '11111111-1111-4111-8111-111111111111';
const SESSION = '22222222-2222-4222-8222-222222222222';
const INTERNAL = 'hot-doors-internal-secret-at-least-32-bytes';
const EDGE = 'hot-doors-edge-authority-secret-at-least-32-bytes';
const WS = 'hot-doors-ws-authority-secret-at-least-32-bytes';

function eligibleReply(input: CurrentAuthorityInput): CurrentAuthorityResult {
  const now = new Date('2026-12-02T12:00:00.000Z');
  const credentialId = input.credential.kind === 'session' ? input.credential.sessionId : input.credential.apiKeyId;
  return {
    subject: input,
    checkedAt: now.toISOString(),
    status: 'eligible',
    account: { userId: input.userId, status: 'active', kycTier: 'basic', archived: false },
    credential: { kind: input.credential.kind, ownership: { id: credentialId, userId: input.userId, revoked: false } },
    subAccount: null,
    version: '1',
    leaseExpiresAt: new Date(now.getTime() + 5000).toISOString(),
  };
}

function keyFor(service: ServiceName) {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const pkcs8 = privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64url');
  const x = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url');
  return { pkcs8, entry: { kid: `${service}.a`, svc: service, use: 's2s' as const, x } };
}

function fleet() {
  const services = ['svc-edge', 'svc-ws', 'svc-trade', 'svc-pay'] as const satisfies readonly ServiceName[];
  const keys = services.map((service) => [service, keyFor(service)] as const);
  const keyring: Keyring = keys.map(([, k]) => k.entry);
  const signers = Object.fromEntries(
    keys.map(([service, k]) => [service, createServiceSigner({ service, kid: k.entry.kid, privateKey: k.pkcs8, keyring })]),
  ) as Record<(typeof services)[number], ReturnType<typeof createServiceSigner>>;
  return { signers, verifier: createServiceVerifier({ self: 'svc-identity', keyring, bootSecond: 0 }) };
}

describe('createHotDoorsHttpInterceptor', () => {
  it('serves trading-restriction and currentAuthority directly over HTTP with full auth checks and falls through on everything else', async () => {
    const logged: Array<{ method: string; url: string }> = [];
    const { signers, verifier } = fleet();
    const fakeSql = (async () => [
      { id: USER, restricted: false, self_frozen: false, email_verified_at: new Date(TEST_NOW_MS), rank_xp: '1500' },
    ]) as never;
    const intercept = createHotDoorsHttpInterceptor({
      sql: fakeSql,
      rank: { feeDiscountBpsForXp: (xp) => (BigInt(xp ?? 0) >= 1500n ? 50 : 0) },
      readCurrentAuthority: async (input) => eligibleReply(input),
      internalSecret: INTERNAL,
      bodyBind: 'require',
      edgeAuthoritySecret: EDGE,
      privateAuthoritySecret: WS,
      s2s: { verifier, mode: 'dual' },
      onIncomingRequest: (method, url) => logged.push({ method, url }),
    });
    const app = Fastify({
      serverFactory: (handler) =>
        http.createServer((req, res) => {
          if (intercept(req, res)) return;
          handler(req, res);
        }),
    });
    app.get('/health', async () => ({ ok: true }));
    app.post('/trpc/accountControls.currentAuthority', async (req) => ({ fallback: true, query: req.query }));
    const address = await app.listen({ host: '127.0.0.1', port: 0 });
    try {
      const trUrl = `${address}/internal/trading-restriction/${USER}`;
      const trOk = await fetch(trUrl, { headers: serviceAuthHeadersForBody('svc-trade', INTERNAL, '') });
      expect(trOk.status).toBe(200);
      expect(await trOk.json()).toEqual({
        userId: USER,
        restricted: false,
        selfFrozen: false,
        emailProof: 'accepted',
        rankFeeDiscountBps: 50,
      });

      const trKeyOk = await fetch(trUrl, {
        headers: signers['svc-trade'].headers({ audience: 'svc-identity', method: 'GET', url: new URL(trUrl), body: '' }),
      });
      expect(trKeyOk.status).toBe(200);

      const trForbidden = await fetch(trUrl, { headers: serviceAuthHeadersForBody('svc-pay', INTERNAL, '') });
      expect(trForbidden.status).toBe(403);

      const trUnauth = await fetch(trUrl);
      expect(trUnauth.status).toBe(401);

      const caUrl = `${address}/trpc/accountControls.currentAuthority`;
      const subject: CurrentAuthorityInput = { userId: USER, credential: { kind: 'session', sessionId: SESSION } };
      const body = JSON.stringify(subject);
      const caOk = await fetch(caUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...serviceAuthHeadersForBody('svc-edge', EDGE, body) },
        body,
      });
      expect(caOk.status).toBe(200);
      expect(z.object({ result: z.object({ data: currentAuthorityResultSchema }) }).parse(await caOk.json()).result.data).toMatchObject({
        status: 'eligible',
        subject,
      });

      const caTampered = await fetch(caUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...serviceAuthHeadersForBody('svc-edge', EDGE, '{}') },
        body,
      });
      expect(caTampered.status).toBe(401);

      const caPoison = await fetch(caUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...serviceAuthHeadersForBody('svc-edge', EDGE, '{"__proto__":{}}') },
        body: '{"__proto__":{}}',
      });
      expect(caPoison.status).toBe(400);

      const caBatch = await fetch(`${caUrl}?batch=1`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });
      expect(caBatch.status).toBe(200);
      expect(await caBatch.json()).toMatchObject({ fallback: true });

      const health = await fetch(`${address}/health`);
      expect(health.status).toBe(200);
      expect(await health.json()).toEqual({ ok: true });

      expect(logged.length).toBeGreaterThanOrEqual(7);
    } finally {
      await app.close();
    }
  });

  it('folds tradeCrypto from listKycCapabilities on the raw HTTP trading-restriction door and handles not_found and errors cleanly', async () => {
    let mode: 'active' | 'inactive' | 'not_found' | 'error' = 'active';
    const fakeSql = (async () => [
      { id: USER, restricted: false, self_frozen: false, email_verified_at: new Date(TEST_NOW_MS), rank_xp: '1500' },
    ]) as never;
    const capsWith = (state: KycCapabilityState) => ({
      mapped: true,
      capabilities: KYC_CAPABILITIES.map((capability) => ({
        capability,
        state: capability === 'trade_crypto' ? state : 'active',
        grantedAt: 'basic' as const,
        reasonCode: null,
        reasonText: null,
        changedAt: null,
      })),
    });
    const intercept = createHotDoorsHttpInterceptor({
      sql: fakeSql,
      rank: { feeDiscountBpsForXp: () => 50 },
      listKycCapabilities: async () => {
        if (mode === 'not_found') throw Object.assign(new Error('User not found'), { code: 'auth.not_found' });
        if (mode === 'error') throw new Error('TEST: db timeout');
        return capsWith(mode);
      },
      readCurrentAuthority: async (input) => eligibleReply(input),
      internalSecret: INTERNAL,
      bodyBind: 'require',
    });
    const app = Fastify({
      serverFactory: (handler) =>
        http.createServer((req, res) => {
          if (intercept(req, res)) return;
          handler(req, res);
        }),
    });
    const address = await app.listen({ host: '127.0.0.1', port: 0 });
    try {
      const trUrl = `${address}/internal/trading-restriction/${USER}`;
      const authHeaders = () => serviceAuthHeadersForBody('svc-trade', INTERNAL, '');

      const active = await fetch(trUrl, { headers: authHeaders() });
      expect(active.status).toBe(200);
      expect(await active.json()).toEqual({
        userId: USER,
        restricted: false,
        selfFrozen: false,
        emailProof: 'accepted',
        rankFeeDiscountBps: 50,
        tradeCrypto: 'active',
      });

      mode = 'inactive';
      const inactive = await fetch(trUrl, { headers: authHeaders() });
      expect(inactive.status).toBe(200);
      expect(await inactive.json()).toMatchObject({ tradeCrypto: 'inactive' });

      mode = 'not_found';
      const notFound = await fetch(trUrl, { headers: authHeaders() });
      expect(notFound.status).toBe(404);
      expect(await notFound.json()).toMatchObject({ code: 'identity.account_not_found' });

      mode = 'error';
      const failed = await fetch(trUrl, { headers: authHeaders() });
      expect(failed.status).toBe(503);
      expect(await failed.json()).toMatchObject({ code: 'identity.trading_restriction_unavailable' });
    } finally {
      await app.close();
    }
  });

  it('serves single-SQL kyc policy over raw HTTP in 1 SQL query and handles 404 and 503 cleanly', async () => {
    const capabilityMap = parseKycCapabilitiesByLevel(JSON.stringify({ basic: ['trade_crypto'] }));
    let mode: 'active' | 'inactive' | 'not_found' | 'error' = 'active';
    let queries = 0;
    const fakeSql = (async () => {
      queries++;
      if (mode === 'error') throw new Error('TEST: db timeout');
      if (mode === 'not_found') return [];
      return [
        {
          id: USER,
          restricted: false,
          self_frozen: false,
          email_verified_at: new Date(TEST_NOW_MS),
          rank_xp: '1500',
          recorded_tier: 'basic',
          trading_cleared: false,
          screening_held: false,
          trade_crypto_state: mode === 'inactive' ? 'inactive' : 'active',
        },
      ];
    }) as never;
    const intercept = createHotDoorsHttpInterceptor({
      sql: fakeSql,
      rank: { feeDiscountBpsForXp: () => 50 },
      kyc: { capabilities: capabilityMap, openLevel: null },
      readCurrentAuthority: async (input) => eligibleReply(input),
      internalSecret: INTERNAL,
      bodyBind: 'require',
    });
    const app = Fastify({
      serverFactory: (handler) =>
        http.createServer((req, res) => {
          if (intercept(req, res)) return;
          handler(req, res);
        }),
    });
    const address = await app.listen({ host: '127.0.0.1', port: 0 });
    try {
      const trUrl = `${address}/internal/trading-restriction/${USER}`;
      const authHeaders = () => serviceAuthHeadersForBody('svc-trade', INTERNAL, '');

      queries = 0;
      const active = await fetch(trUrl, { headers: authHeaders() });
      expect(active.status).toBe(200);
      expect(queries).toBe(1);
      expect(await active.json()).toEqual({
        userId: USER,
        restricted: false,
        selfFrozen: false,
        emailProof: 'accepted',
        rankFeeDiscountBps: 50,
        tradeCrypto: 'active',
      });

      mode = 'inactive';
      queries = 0;
      const inactive = await fetch(trUrl, { headers: authHeaders() });
      expect(inactive.status).toBe(200);
      expect(queries).toBe(1);
      expect(await inactive.json()).toMatchObject({ tradeCrypto: 'inactive' });

      mode = 'not_found';
      queries = 0;
      const notFound = await fetch(trUrl, { headers: authHeaders() });
      expect(notFound.status).toBe(404);
      expect(queries).toBe(1);
      expect(await notFound.json()).toMatchObject({ code: 'identity.account_not_found' });

      mode = 'error';
      queries = 0;
      const failed = await fetch(trUrl, { headers: authHeaders() });
      expect(failed.status).toBe(503);
      expect(queries).toBe(1);
      expect(await failed.json()).toMatchObject({ code: 'identity.trading_restriction_unavailable' });
    } finally {
      await app.close();
    }
  });
});
