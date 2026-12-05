import { describe, expect, it } from 'vitest';
import { issueAccessToken, type TokenConfig } from '@intafaced/auth';
import { createEdgeContext, router, serviceAuthHeadersForBody } from '@intafaced/contracts';
import { IDENTITY_EMBEDDED_WALLET_PROVISION } from '@intafaced/contracts/identity-embedded-wallet-procedures';
import { mountRecord, TRPCError } from '@intafaced/contracts/procedure-mount';
import { exchangePrincipal } from './principal-exchange.js';
import { prepareUpstreamRequestHeaders } from './refresh-cookie-proxy.js';
import { REQUEST_ID_HEADER } from './reply-envelope.js';
import { currentAuthorityTestReply } from './test-current-authority.js';

/**
 * A signed-in person reaching `/api/identity/trpc/embeddedWallet.provision` through the edge must be
 * refused, even with `identity:write` and forged service headers. Only `svc-protocol` calling service-to-service with
 * the person's edge-signed principal forwarded may reach it.
 */

const TOKENS: TokenConfig = {
  secret: 'edge-embedded-wallet-jwt-secret-32-chars',
  issuer: 'intafaced',
  audience: 'intafaced',
  accessTtlSeconds: 900,
};
const EDGE_SECRET = 'edge-embedded-wallet-principal-secret-32';
const INTERNAL_SECRET = 'edge-embedded-wallet-internal-secret-32!';
const AUTHORITY_SECRET = 'edge-embedded-wallet-authority-secret-32';

const USER = '11111111-1111-4111-8111-111111111111';
const SESSION = '22222222-2222-4222-8222-222222222222';
const ADDRESS = '0x52908400098527886E0F7030069857D2E4169EE7';
const PASSKEY = { credentialId: 'Y3JlZC1h', publicKey: 'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE', algorithm: -7 as const };
const BODY = JSON.stringify({ passkey: PASSKEY });

const exchangeOptions = {
  tokens: TOKENS,
  edgeSecret: EDGE_SECRET,
  region: 'US',
  identityUrl: 'http://identity.test',
  identityOwnershipSecret: AUTHORITY_SECRET,
  fetch: async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) =>
    currentAuthorityTestReply(input, init, { expectedUserId: USER, expectedCredentialId: SESSION }) ?? new Response(null, { status: 404 }),
};

const identityContext = createEdgeContext({
  secret: EDGE_SECRET,
  internalSecret: INTERNAL_SECRET,
  serviceName: 'svc-identity',
});

function provisionDoor() {
  const calls: string[] = [];
  const app = router({
    embeddedWallet: router({
      provision: mountRecord(
        IDENTITY_EMBEDDED_WALLET_PROVISION,
        ({ ctx }) => {
          if (!ctx.principal) throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Authentication required' });
          calls.push(ctx.principal.userId);
          return { walletId: 'sub-1/wallet-1', address: ADDRESS, ownerRef: ctx.principal.userId };
        },
        () => undefined,
      ),
    }),
  });
  return { app, calls };
}

async function forwardedThroughEdge(extraHeaders: Record<string, string> = {}): Promise<Record<string, string>> {
  const { token } = await issueAccessToken(
    { userId: USER, sessionId: SESSION, scopes: ['identity:read', 'identity:write'], tier: 'basic', mfa: false },
    TOKENS,
  );
  const exchanged = await exchangePrincipal(
    {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      ...extraHeaders,
    },
    exchangeOptions,
  );
  expect(exchanged.rejected).toBeNull();
  expect(exchanged.principal?.userId).toBe(USER);
  return {
    ...prepareUpstreamRequestHeaders('/api/identity/trpc/embeddedWallet.provision', exchanged.headers),
    [REQUEST_ID_HEADER]: 'req-edge-provision',
  };
}

describe('embeddedWallet.provision across the edge boundary (#12385)', () => {
  it('refuses a signed-in person calling /api/identity/trpc/embeddedWallet.provision directly through the edge, even with forged service headers', async () => {
    const forged = {
      ...serviceAuthHeadersForBody('svc-protocol', INTERNAL_SECRET, BODY),
      'x-intafaced-s2s-kid': 'svc-protocol.a',
      'x-intafaced-s2s-sig': 'forged',
    };
    const upstreamHeaders = await forwardedThroughEdge(forged);
    expect(upstreamHeaders['x-intafaced-service']).toBeUndefined();
    expect(upstreamHeaders['x-intafaced-service-sig']).toBeUndefined();

    const { app, calls } = provisionDoor();
    const ctx = identityContext({
      method: 'POST',
      url: '/trpc/embeddedWallet.provision',
      headers: upstreamHeaders,
      body: BODY,
      id: 'req-direct',
    });
    expect(ctx.principal?.userId).toBe(USER);
    expect(ctx.service).toBeNull();

    await expect(app.createCaller(ctx).embeddedWallet.provision({ passkey: PASSKEY })).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
    expect(calls).toEqual([]);
  });

  it('refuses another service calling embeddedWallet.provision, and admits only svc-protocol with the person forwarded', async () => {
    const forwarded = await forwardedThroughEdge();
    const { app, calls } = provisionDoor();

    const otherCtx = identityContext({
      method: 'POST',
      url: '/trpc/embeddedWallet.provision',
      headers: { ...forwarded, ...serviceAuthHeadersForBody('svc-trade', INTERNAL_SECRET, BODY) },
      body: BODY,
      id: 'req-other-service',
    });
    expect(otherCtx.service).toBe('svc-trade');
    await expect(app.createCaller(otherCtx).embeddedWallet.provision({ passkey: PASSKEY })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    expect(calls).toEqual([]);

    const protocolCtx = identityContext({
      method: 'POST',
      url: '/trpc/embeddedWallet.provision',
      headers: { ...forwarded, ...serviceAuthHeadersForBody('svc-protocol', INTERNAL_SECRET, BODY) },
      body: BODY,
      id: 'req-protocol-service',
    });
    expect(protocolCtx.service).toBe('svc-protocol');
    expect(protocolCtx.principal?.userId).toBe(USER);
    await expect(app.createCaller(protocolCtx).embeddedWallet.provision({ passkey: PASSKEY })).resolves.toEqual({
      walletId: 'sub-1/wallet-1',
      address: ADDRESS,
      ownerRef: USER,
    });
    expect(calls).toEqual([USER]);
  });
});
