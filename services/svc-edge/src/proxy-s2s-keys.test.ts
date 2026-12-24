import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createServiceSigner, createServiceVerifier } from '@intafaced/contracts/service-keys';
import { router, serviceProcedure, serviceProcedureFor } from '@intafaced/contracts/trpc';
import { verifyServiceRequest } from '@intafaced/contracts/service-auth-http';
import type { Context, Keyring, ServiceAuthMode, ServiceName } from '@intafaced/contracts';
import { stripReserved } from './principal-exchange.js';
import { prepareUpstreamRequestHeaders } from './refresh-cookie-proxy.js';
import { REQUEST_ID_HEADER } from './reply-envelope.js';
import { identityCallHeaders, type EdgeS2s } from './s2s.js';

const proxyForwardHeaders = (pathname: string, headers: Record<string, string>, requestId: string) => ({
  ...prepareUpstreamRequestHeaders(pathname, headers),
  [REQUEST_ID_HEADER]: requestId,
});

function keys() {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const pkcs8 = privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64url');
  const x = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url');
  const keyring: Keyring = [{ kid: 'svc-edge.a', svc: 'svc-edge', use: 's2s', x }];
  const signer = createServiceSigner({ service: 'svc-edge', kid: 'svc-edge.a', privateKey: pkcs8, keyring });
  return {
    s2s: (mode: ServiceAuthMode): EdgeS2s => ({ signer, mode }),
    verifier: (self: ServiceName) => createServiceVerifier({ self, keyring, bootSecond: 0 }),
  };
}

const AWARD_XP = 'http://identity.test/trpc/rank.awardXp';
const BODY = '{"userId":"u-victim","xp":"1000000"}';

const callerHeaders = {
  'content-type': 'application/json',
  'x-intafaced-s2s-kid': 'svc-edge.a',
  'X-Intafaced-S2S-Signature': 'sig',
  'x-intafaced-service': 'svc-edge',
  'x-intafaced-signature': 'sig',
  cookie: 'if_refresh=abc',
  accept: 'application/json',
};

const doors = router({
  anyService: serviceProcedure.mutation(() => ({ ok: true })),
  edgeOnly: serviceProcedureFor(['svc-edge']).mutation(() => ({ ok: true })),
});

const ctxFor = (service: string | null): Context => ({ principal: null, service, region: 'DE', requestId: 'r1' }) as Context;

function judged(k: ReturnType<typeof keys>, headers: Record<string, string>, url = AWARD_XP, body = BODY) {
  const u = new URL(url);
  return verifyServiceRequest(
    { method: 'POST', url: u.pathname + u.search, headers, body },
    { verifier: k.verifier('svc-identity'), mode: 'keypair' },
  );
}

describe('the proxy forward carries no service identity', () => {
  it('an anonymous forward reaches a service door as no service, and both kinds of service door refuse it', async () => {
    const k = keys();
    const headers = proxyForwardHeaders('/api/identity/trpc/rank.awardXp', stripReserved(callerHeaders), 'req-3');
    const verdict = judged(k, headers);
    expect(verdict.service).toBeNull();
    const caller = doors.createCaller(ctxFor(verdict.service));
    await expect(caller.anyService()).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    await expect(caller.edgeOnly()).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it("the edge's own call is still signed as svc-edge and passes the door that names it", async () => {
    const k = keys();
    for (const mode of ['dual', 'keypair'] as const) {
      const headers = identityCallHeaders('s'.repeat(32), k.s2s(mode), {
        method: 'POST',
        target: AWARD_XP,
        body: BODY,
        contentType: 'application/json',
      });
      const verdict = judged(k, { ...headers, 'content-type': 'application/json' });
      expect(verdict).toMatchObject({ service: 'svc-edge', scheme: 'keypair', rejected: null });
      await expect(doors.createCaller(ctxFor(verdict.service)).edgeOnly()).resolves.toEqual({ ok: true });
    }
  });

  it('a browser cannot bring its own service signature: every x-intafaced-* header is stripped', () => {
    const stripped = stripReserved({
      'x-intafaced-s2s-kid': 'svc-trade.a',
      'X-Intafaced-S2S-Signature': 'sig',
      'x-intafaced-service': 'svc-ledger',
      'x-intafaced-signature': 'sig',
      accept: 'application/json',
    });
    expect(stripped).toEqual({ accept: 'application/json' });
  });
});
