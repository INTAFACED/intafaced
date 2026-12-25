import { generateKeyPairSync } from 'node:crypto';
import http from 'node:http';
import Fastify from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getAddress } from 'viem';
import type { Keyring, ServiceName } from '@intafaced/contracts';
import { PROTOCOL_VENUE_WALLET_CHECK } from '@intafaced/contracts/protocol-wallet-procedures';
import { trpcRecordReply, trpcRecordRequest } from '@intafaced/contracts/procedure-trpc';
import { serviceAuthHeadersForBody } from '@intafaced/contracts/service-auth';
import { createServiceSigner, createServiceVerifier } from '@intafaced/contracts/service-keys';
import { MemoryEmbeddedWalletStore } from '../embedded-wallet/embedded.js';
import {
  MemoryVenueConnectionStore,
  checkVenueWalletLive,
  walletSanctionsFromSetting,
  type VenueConnectionDeps,
  type WalletSanctionsList,
} from './connection.js';
import { createProtocolHotDoorsHttpInterceptor } from './hot-doors-http.js';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const USER = '11111111-1111-4111-8111-111111111111';
const OTHER_USER = '22222222-2222-4222-8222-222222222222';
const WALLET = getAddress('0x1111111111111111111111111111111111111111');
const EMBEDDED = getAddress('0x2222222222222222222222222222222222222222');
const SANCTIONED = getAddress('0x3333333333333333333333333333333333333333');
const INTERNAL = 'protocol-hot-doors-internal-secret-32b';
const CHAIN_ID = 84532;

function keyFor(service: ServiceName) {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const pkcs8 = privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64url');
  const x = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url');
  return { pkcs8, entry: { kid: `${service}.a`, svc: service, use: 's2s' as const, x } };
}

function fleet() {
  const services = ['svc-trade', 'svc-bank'] as const satisfies readonly ServiceName[];
  const keys = services.map((service) => [service, keyFor(service)] as const);
  const keyring: Keyring = keys.map(([, k]) => k.entry);
  const signers = Object.fromEntries(
    keys.map(([service, k]) => [service, createServiceSigner({ service, kid: k.entry.kid, privateKey: k.pkcs8, keyring })]),
  ) as Record<(typeof services)[number], ReturnType<typeof createServiceSigner>>;
  return { signers, verifier: createServiceVerifier({ self: 'svc-protocol', keyring, bootSecond: 0 }) };
}

describe('createProtocolHotDoorsHttpInterceptor', () => {
  it('serves POST /trpc/venueWallet.check over raw HTTP with full S2S auth, live DB + sanctions checks, zero caching, and exact tRPC wire envelopes', async () => {
    const { signers, verifier } = fleet();
    const store = new MemoryVenueConnectionStore();
    const embedded = new MemoryEmbeddedWalletStore();
    let sanctions: WalletSanctionsList | null = walletSanctionsFromSetting(SANCTIONED, 'test');
    let failDb = false;

    const now = new Date(TEST_NOW_MS);
    const expiresAt = new Date(TEST_NOW_MS + 3_600_000);
    await store.open({
      userId: USER,
      chainId: CHAIN_ID,
      address: WALLET,
      nonce: 'nonce-1',
      connectedAt: now,
      expiresAt,
    });
    await embedded.insert({
      userId: USER,
      idempotencyKey: `wallet:embedded:${USER}`,
      provider: 'turnkey',
      providerWalletId: 'w-1',
      address: EMBEDDED,
      test: false,
      createdAt: now,
    });

    const deps: VenueConnectionDeps & { embedded: MemoryEmbeddedWalletStore } = {
      chainId: () => CHAIN_ID,
      store,
      session: () => null,
      ttlSeconds: () => 3600,
      sanctions: () => sanctions,
      embedded,
    };

    const intercept = createProtocolHotDoorsHttpInterceptor({
      checkVenueWallet: async (input) => {
        if (failDb) throw new Error('TEST: postgres unavailable');
        return checkVenueWalletLive(deps, input);
      },
      internalSecret: INTERNAL,
      s2s: { verifier, mode: 'dual' },
    });

    const app = Fastify({
      serverFactory: (handler) =>
        http.createServer((req, res) => {
          if (intercept(req, res)) return;
          handler(req, res);
        }),
    });
    app.get('/health', async () => ({ ok: true }));
    app.post('/trpc/venueWallet.check', async (req) => ({ fallback: true, query: req.query }));
    const address = await app.listen({ host: '127.0.0.1', port: 0 });

    try {
      const checkUrl = `${address}/trpc/venueWallet.check`;
      const callShared = (body: string, service = 'svc-trade') =>
        fetch(checkUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...serviceAuthHeadersForBody(service, INTERNAL, body) },
          body,
        });

      // Valid external wallet check over shared-secret S2S using procedure-trpc client encoding/decoding.
      const sent = trpcRecordRequest(PROTOCOL_VENUE_WALLET_CHECK, address, { userId: USER, address: WALLET.toLowerCase() });
      const okShared = await callShared(sent.body!);
      expect(okShared.status).toBe(200);
      expect(trpcRecordReply(PROTOCOL_VENUE_WALLET_CHECK, await okShared.json())).toEqual({
        address: WALLET,
        live: true,
        expiresAt: expiresAt.toISOString(),
      });

      // Valid embedded wallet check over Ed25519 keypair S2S.
      const embBody = JSON.stringify({ userId: USER, address: EMBEDDED });
      const okKey = await fetch(checkUrl, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...signers['svc-trade'].headers({
            audience: 'svc-protocol',
            method: 'POST',
            url: new URL(checkUrl),
            body: embBody,
            context: { contentType: 'application/json' },
          }),
        },
        body: embBody,
      });
      expect(okKey.status).toBe(200);
      expect(trpcRecordReply(PROTOCOL_VENUE_WALLET_CHECK, await okKey.json())).toEqual({
        address: EMBEDDED,
        live: true,
        expiresAt: null,
      });

      // Auth checks: missing auth -> 401, tampered body -> 401, failed keypair does not fall back to shared secret -> 401, wrong service -> 403.
      const unauth = await fetch(checkUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: embBody });
      expect(unauth.status).toBe(401);
      expect(await unauth.json()).toMatchObject({ error: { code: -32001, data: { code: 'UNAUTHORIZED', httpStatus: 401 } } });

      const tampered = await fetch(checkUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...serviceAuthHeadersForBody('svc-trade', INTERNAL, '{}') },
        body: embBody,
      });
      expect(tampered.status).toBe(401);

      const badKeyWithGoodShared = await fetch(checkUrl, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...signers['svc-trade'].headers({
            audience: 'svc-protocol',
            method: 'POST',
            url: new URL(checkUrl),
            body: '{}',
            context: { contentType: 'application/json' },
          }),
          ...serviceAuthHeadersForBody('svc-trade', INTERNAL, embBody),
        },
        body: embBody,
      });
      expect(badKeyWithGoodShared.status).toBe(401);

      const wrongService = await callShared(embBody, 'svc-bank');
      expect(wrongService.status).toBe(403);
      expect(await wrongService.json()).toMatchObject({
        error: { code: -32003, data: { code: 'FORBIDDEN', httpStatus: 403, cause: { code: 's2s.caller_forbidden' } } },
      });

      // Validation & malformed JSON checks.
      const badJson = await callShared('{not-json');
      expect(badJson.status).toBe(400);

      const poison = await callShared('{"__proto__":{}}');
      expect(poison.status).toBe(400);

      const badInput = await callShared(JSON.stringify({ userId: 'not-a-uuid', address: WALLET }));
      expect(badInput.status).toBe(400);
      expect(await badInput.json()).toMatchObject({ error: { code: -32600, data: { code: 'BAD_REQUEST', httpStatus: 400 } } });

      // Zero caching: sanctions addition takes effect immediately on the very next call.
      sanctions = walletSanctionsFromSetting(`${SANCTIONED},${WALLET}`, 'test');
      const blocked = await callShared(sent.body!);
      expect(blocked.status).toBe(403);
      expect(await blocked.json()).toMatchObject({
        error: {
          code: -32003,
          message: expect.stringMatching(/^protocol\.wallet_sanctioned: /),
          data: { code: 'FORBIDDEN', httpStatus: 403, path: 'venueWallet.check', cause: { code: 'protocol.wallet_sanctioned' } },
        },
      });

      // Sanctions unset fails closed with 412.
      sanctions = null;
      const unset = await callShared(sent.body!);
      expect(unset.status).toBe(412);
      expect(await unset.json()).toMatchObject({
        error: {
          code: -32012,
          message: expect.stringMatching(/^protocol\.wallet_sanctions_unset: /),
          data: { code: 'PRECONDITION_FAILED', httpStatus: 412, cause: { code: 'protocol.wallet_sanctions_unset' } },
        },
      });

      // Restore sanctions list, then disconnect wallet -> immediate 412 (zero caching).
      sanctions = walletSanctionsFromSetting(SANCTIONED, 'test');
      expect((await callShared(sent.body!)).status).toBe(200);
      await store.revoke(USER, CHAIN_ID, WALLET, now);
      const disconnected = await callShared(sent.body!);
      expect(disconnected.status).toBe(412);
      expect(await disconnected.json()).toMatchObject({
        error: {
          code: -32012,
          message: expect.stringMatching(/^protocol\.venue_connection_none: /),
          data: { code: 'PRECONDITION_FAILED', httpStatus: 412, cause: { code: 'protocol.venue_connection_none' } },
        },
      });

      // Wrong user -> 412.
      const wrongUser = await callShared(JSON.stringify({ userId: OTHER_USER, address: EMBEDDED }));
      expect(wrongUser.status).toBe(412);

      // Expired connection -> 412.
      await store.open({
        userId: USER,
        chainId: CHAIN_ID,
        address: WALLET,
        nonce: 'nonce-2',
        connectedAt: now,
        expiresAt: new Date(TEST_NOW_MS - 1_000),
      });
      const expired = await callShared(sent.body!);
      expect(expired.status).toBe(412);
      expect(await expired.json()).toMatchObject({
        error: {
          code: -32012,
          message: expect.stringMatching(/^protocol\.venue_connection_expired: /),
          data: { code: 'PRECONDITION_FAILED', httpStatus: 412, cause: { code: 'protocol.venue_connection_expired' } },
        },
      });

      // Unexpected DB error -> 500 without leaking raw message or stack.
      failDb = true;
      const failed = await callShared(embBody);
      expect(failed.status).toBe(500);
      const failedText = await failed.text();
      expect(failedText).not.toContain('postgres unavailable');
      expect(JSON.parse(failedText)).toMatchObject({
        error: {
          code: -32603,
          message: 'Protocol request failed',
          data: { code: 'INTERNAL_SERVER_ERROR', httpStatus: 500, path: 'venueWallet.check' },
        },
      });

      // Batch and other routes fall through to Fastify.
      const batch = await fetch(`${checkUrl}?batch=1`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });
      expect(batch.status).toBe(200);
      expect(await batch.json()).toMatchObject({ fallback: true });

      const health = await fetch(`${address}/health`);
      expect(health.status).toBe(200);
      expect(await health.json()).toEqual({ ok: true });
    } finally {
      await app.close();
    }
  });

  it('refuses legacy shared-secret auth in keypair-only S2S mode', async () => {
    const { verifier } = fleet();
    const intercept = createProtocolHotDoorsHttpInterceptor({
      checkVenueWallet: async () => ({ address: WALLET, live: true, expiresAt: null }),
      internalSecret: INTERNAL,
      s2s: { verifier, mode: 'keypair' },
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
      const body = JSON.stringify({ userId: USER, address: WALLET });
      const res = await fetch(`${address}/trpc/venueWallet.check`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...serviceAuthHeadersForBody('svc-trade', INTERNAL, body) },
        body,
      });
      expect(res.status).toBe(401);
    } finally {
      await app.close();
    }
  });
});
