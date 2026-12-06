import { generateKeyPairSync } from 'node:crypto';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import {
  createServiceSigner,
  createServiceVerifier,
  currentAuthorityInputSchema,
  currentAuthorityResultSchema,
  serviceAuthHeaders,
  serviceAuthHeadersForBody,
  type CurrentAuthorityInput,
  type CurrentAuthorityResult,
  type Keyring,
  type ServiceName,
} from '@intafaced/contracts';
import { parseCurrentAuthorityFastInput, registerCurrentAuthorityDoor } from './current-authority-door.js';

const USER = '11111111-1111-4111-8111-111111111111';
const SESSION = '22222222-2222-4222-8222-222222222222';
const KEY_ID = '33333333-3333-4333-8333-333333333333';
const SUB = '44444444-4444-4444-8444-444444444444';

const INTERNAL_SECRET = 'internal-secret-distinct-and-at-least-32-bytes';
const EDGE_SECRET = 'edge-authority-secret-distinct-at-least-32-bytes';
const WS_SECRET = 'ws-authority-secret-distinct-at-least-32-bytes';

function eligibleReply(input: CurrentAuthorityInput): CurrentAuthorityResult {
  const now = new Date('2026-12-02T12:00:00.000Z');
  const lease = new Date(now.getTime() + 5000);
  const credentialId = input.credential.kind === 'session' ? input.credential.sessionId : input.credential.apiKeyId;
  return {
    subject: input,
    checkedAt: now.toISOString(),
    status: 'eligible',
    account: { userId: input.userId, status: 'active', kycTier: 'basic', archived: false },
    credential: {
      kind: input.credential.kind,
      ownership: { id: credentialId, userId: input.userId, revoked: false },
    },
    subAccount: input.subAccountId ? { id: input.subAccountId, parentUserId: input.userId, revoked: false } : null,
    version: '1',
    leaseExpiresAt: lease.toISOString(),
  };
}

function keyFor(service: ServiceName) {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const pkcs8 = privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64url');
  const x = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url');
  return { pkcs8, entry: { kid: `${service}.a`, svc: service, use: 's2s' as const, x } };
}

function keyFleet() {
  const services = ['svc-edge', 'svc-ws', 'svc-trade'] as const satisfies readonly ServiceName[];
  const keys = services.map((service) => [service, keyFor(service)] as const);
  const keyring: Keyring = keys.map(([, k]) => k.entry);
  const signers = Object.fromEntries(
    keys.map(([service, k]) => [service, createServiceSigner({ service, kid: k.entry.kid, privateKey: k.pkcs8, keyring })]),
  ) as Record<(typeof services)[number], ReturnType<typeof createServiceSigner>>;
  return { signers, verifier: createServiceVerifier({ self: 'svc-identity', keyring, bootSecond: 0 }) };
}

describe('parseCurrentAuthorityFastInput', () => {
  it('matches currentAuthorityInputSchema and normalizes valid inputs to lowercase', () => {
    const validCases: unknown[] = [
      { userId: USER.toUpperCase(), credential: { kind: 'session', sessionId: SESSION.toUpperCase() } },
      { userId: USER, credential: { kind: 'api_key', apiKeyId: KEY_ID.toUpperCase() }, subAccountId: SUB.toUpperCase() },
      { userId: USER, credential: { kind: 'session', sessionId: SESSION }, subAccountId: undefined },
    ];
    for (const c of validCases) {
      expect(currentAuthorityInputSchema.safeParse(c).success).toBe(true);
      const parsed = parseCurrentAuthorityFastInput(c);
      expect(parsed).not.toBeNull();
      expect(parsed!.userId).toBe(USER);
    }

    const invalidCases: unknown[] = [
      null,
      undefined,
      'string',
      42,
      [],
      {},
      { userId: 'not-a-guid', credential: { kind: 'session', sessionId: SESSION } },
      { userId: USER, credential: { kind: 'session', sessionId: SESSION }, extra: true },
      { userId: USER, credential: { kind: 'session', sessionId: SESSION, extra: 1 } },
      { userId: USER, credential: { kind: 'session', apiKeyId: KEY_ID } },
      { userId: USER, credential: { kind: 'api_key', sessionId: SESSION } },
      { userId: USER, credential: { kind: 'other', sessionId: SESSION } },
      { userId: USER, credential: { kind: 'session', sessionId: SESSION }, subAccountId: null },
      { userId: USER, credential: { kind: 'session', sessionId: SESSION }, subAccountId: 'bad' },
    ];
    for (const c of invalidCases) {
      expect(currentAuthorityInputSchema.safeParse(c).success).toBe(false);
      expect(parseCurrentAuthorityFastInput(c)).toBeNull();
    }
  });
});

describe('registerCurrentAuthorityDoor', () => {
  const subject: CurrentAuthorityInput = { userId: USER, credential: { kind: 'session', sessionId: SESSION } };
  const payload = JSON.stringify(subject);

  it('admits svc-edge and svc-ws with their dedicated authority secrets and refuses every other secret or tampered call', async () => {
    const seen: CurrentAuthorityInput[] = [];
    const app = Fastify();
    registerCurrentAuthorityDoor(app, {
      readCurrentAuthority: async (input) => {
        seen.push(input);
        return eligibleReply(input);
      },
      internalSecret: INTERNAL_SECRET,
      edgeAuthoritySecret: EDGE_SECRET,
      privateAuthoritySecret: WS_SECRET,
    });
    try {
      const edgeRes = await app.inject({
        method: 'POST',
        url: '/trpc/accountControls.currentAuthority',
        headers: { 'content-type': 'application/json', ...serviceAuthHeadersForBody('svc-edge', EDGE_SECRET, payload) },
        payload,
      });
      expect(edgeRes.statusCode).toBe(200);
      expect(currentAuthorityResultSchema.parse(edgeRes.json().result.data)).toMatchObject({ status: 'eligible', subject });

      const wsRes = await app.inject({
        method: 'POST',
        url: '/trpc/accountControls.currentAuthority',
        headers: { 'content-type': 'application/json', ...serviceAuthHeadersForBody('svc-ws', WS_SECRET, payload) },
        payload,
      });
      expect(wsRes.statusCode).toBe(200);
      expect(seen).toHaveLength(2);

      // Cross-secret, internal secret, unsigned, v1 without body digest, and tampered body are all refused 401.
      const refusedCases = [
        { 'content-type': 'application/json' },
        { 'content-type': 'application/json', ...serviceAuthHeadersForBody('svc-edge', INTERNAL_SECRET, payload) },
        { 'content-type': 'application/json', ...serviceAuthHeadersForBody('svc-edge', WS_SECRET, payload) },
        { 'content-type': 'application/json', ...serviceAuthHeadersForBody('svc-trade', EDGE_SECRET, payload) },
        { 'content-type': 'application/json', ...serviceAuthHeaders('svc-edge', EDGE_SECRET) },
        {
          'content-type': 'application/json',
          ...serviceAuthHeadersForBody('svc-edge', EDGE_SECRET, JSON.stringify({ ...subject, userId: KEY_ID })),
        },
      ];
      for (const headers of refusedCases) {
        const res = await app.inject({ method: 'POST', url: '/trpc/accountControls.currentAuthority', headers, payload });
        expect(res.statusCode).toBe(401);
        expect(res.json().error.data.code).toBe('UNAUTHORIZED');
      }
      expect(seen).toHaveLength(2);

      // Invalid input returns 400 BAD_REQUEST before reading authority.
      const badBody = JSON.stringify({ userId: USER, credential: { kind: 'session', sessionId: SESSION }, extra: 1 });
      const badRes = await app.inject({
        method: 'POST',
        url: '/trpc/accountControls.currentAuthority',
        headers: { 'content-type': 'application/json', ...serviceAuthHeadersForBody('svc-edge', EDGE_SECRET, badBody) },
        payload: badBody,
      });
      expect(badRes.statusCode).toBe(400);
      expect(badRes.json().error.data.code).toBe('BAD_REQUEST');
      expect(seen).toHaveLength(2);
    } finally {
      await app.close();
    }
  });

  it('enforces S2S v3 keypair allowlist and refuses shared secrets in keypair mode', async () => {
    const { signers, verifier } = keyFleet();
    const app = Fastify();
    registerCurrentAuthorityDoor(app, {
      readCurrentAuthority: async (input) => eligibleReply(input),
      internalSecret: INTERNAL_SECRET,
      edgeAuthoritySecret: EDGE_SECRET,
      privateAuthoritySecret: WS_SECRET,
      s2s: { verifier, mode: 'keypair' },
    });
    try {
      const url = new URL('http://localhost/trpc/accountControls.currentAuthority');
      for (const signer of [signers['svc-edge'], signers['svc-ws']]) {
        const res = await app.inject({
          method: 'POST',
          url: '/trpc/accountControls.currentAuthority',
          headers: {
            'content-type': 'application/json',
            ...signer.headers({
              audience: 'svc-identity',
              method: 'POST',
              url,
              body: payload,
              context: { contentType: 'application/json' },
            }),
          },
          payload,
        });
        expect(res.statusCode).toBe(200);
      }

      // A valid keypair for another service is refused 401.
      const tradeRes = await app.inject({
        method: 'POST',
        url: '/trpc/accountControls.currentAuthority',
        headers: {
          'content-type': 'application/json',
          ...signers['svc-trade'].headers({
            audience: 'svc-identity',
            method: 'POST',
            url,
            body: payload,
            context: { contentType: 'application/json' },
          }),
        },
        payload,
      });
      expect(tradeRes.statusCode).toBe(401);

      // Shared secret is refused in keypair mode.
      const sharedRes = await app.inject({
        method: 'POST',
        url: '/trpc/accountControls.currentAuthority',
        headers: { 'content-type': 'application/json', ...serviceAuthHeadersForBody('svc-edge', EDGE_SECRET, payload) },
        payload,
      });
      expect(sharedRes.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  it('delegates ?batch=1 requests to trpcFallback', async () => {
    let fallbackCalled = 0;
    const app = Fastify();
    registerCurrentAuthorityDoor(app, {
      readCurrentAuthority: async (input) => eligibleReply(input),
      internalSecret: INTERNAL_SECRET,
      edgeAuthoritySecret: EDGE_SECRET,
      trpcFallback: async (_req, reply) => {
        fallbackCalled++;
        reply.code(200).send([{ result: { data: { delegated: true } } }]);
      },
    });
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/trpc/accountControls.currentAuthority?batch=1',
        headers: { 'content-type': 'application/json' },
        payload: JSON.stringify({ '0': subject }),
      });
      expect(res.statusCode).toBe(200);
      expect(fallbackCalled).toBe(1);
    } finally {
      await app.close();
    }
  });
});
