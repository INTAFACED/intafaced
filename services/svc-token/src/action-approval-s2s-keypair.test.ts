import { generateEdgePrincipalKeyPair } from '@intafaced/contracts/edge';
import { verifyServiceRequest } from '@intafaced/contracts/service-auth-http';
import { createServiceSigner, createServiceVerifier } from '@intafaced/contracts/service-keys';
import { describe, expect, it, vi } from 'vitest';
import { createIdentityApprovalClient } from './action-approval-consume.js';

const LEGACY_SECRET = 's'.repeat(32);

describe('svc-token action approval client under S2S v3 keypair mode', () => {
  it('signs actionApproval.consume with the svc-token S2S key, which the identity keypair door accepts', async () => {
    const { privateKey, publicKey } = generateEdgePrincipalKeyPair();
    const keyring = [{ kid: 'svc-token.k1', svc: 'svc-token' as const, use: 's2s' as const, x: publicKey }];
    const signer = createServiceSigner({ service: 'svc-token', kid: 'svc-token.k1', privateKey, keyring });
    const verifier = createServiceVerifier({ self: 'svc-identity', keyring });

    const consumeReq = {
      approvalId: 'appr-1',
      operationId: 'op-1',
      payloadHash: 'sha256:abc',
      targetService: 'svc-token',
      targetId: 'token.revenue.distribute',
      expectedVersion: 'w1',
    };
    const approvedRow = {
      ...consumeReq,
      actionType: 'token.revenue.distribute',
      requesterId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      approverId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      requesterIsFounder: true,
      approverIsFounder: true,
      policyVersion: 'v1',
      createdAt: '2026-09-09T12:00:00.000Z',
      expiresAt: '2026-09-09T12:10:00.000Z',
      status: 'CONSUMED' as const,
    };

    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      const parsed = new URL(url);
      const rawHeaders = (init.headers ?? {}) as Record<string, string>;
      const headers = Object.fromEntries(Object.entries(rawHeaders).map(([k, v]) => [k.toLowerCase(), v]));
      const auth = verifyServiceRequest(
        { method: init.method ?? 'POST', url: parsed.pathname + parsed.search, headers, body: init.body },
        { verifier, legacySecret: LEGACY_SECRET, mode: 'keypair' },
      );
      if (auth.service !== 'svc-token' || auth.scheme !== 'keypair') {
        return {
          ok: false,
          status: 401,
          json: async () => ({ error: auth.rejected }),
          text: async () => JSON.stringify({ error: auth.rejected }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ result: { data: { json: approvedRow } } }),
        text: async () => JSON.stringify({ result: { data: { json: approvedRow } } }),
      };
    });

    vi.stubGlobal('fetch', fetchMock);
    try {
      const factory = createIdentityApprovalClient as (
        baseUrl: string,
        internalSecret: string,
        s2s?: { signer: typeof signer; mode: 'dual' | 'keypair' },
      ) => ReturnType<typeof createIdentityApprovalClient>;

      const client = factory('http://identity.test', LEGACY_SECRET, { signer, mode: 'keypair' });
      const result = await client.consume(consumeReq);
      expect(result.status).toBe('CONSUMED');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
