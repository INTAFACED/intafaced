import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import { issueAccessToken, type TokenConfig } from '@intafaced/auth';
import { EDGE_PRINCIPAL_HEADER } from '@intafaced/contracts';
import { resetEdgeAuthorityState } from './live-authority.js';
import { exchangePrincipal } from './principal-exchange.js';
import { currentAuthorityTestReply } from './test-current-authority.js';

/*
 * A key bound to a sub-account reaches only the routes that answer for that sub-account, whichever way the key shows
 * up at the edge: as the raw key or as the access token identity exchanged it for (a token naming a key carries kid).
 * A tab acting as a sub-account (a session token, no kid) and a token naming no sub-account are held to nothing here.
 * So, for any bearer token, sub-account or not, key or session, on any method and path: the edge refuses it as
 * "invalid", forwarding no principal, exactly when it names a key and a sub-account and the route is not on the
 * sub-account key allowlist; every other token goes through with its sub-account intact.
 */

const tokens: TokenConfig = {
  secret: 'edge-test-jwt-signing-secret-32-chars',
  issuer: 'intafaced',
  audience: 'intafaced',
  accessTtlSeconds: 900,
};
const EDGE_SECRET = 'edge-test-principal-secret-32-chars!';
const AUTHORITY_SECRET = 'edge-test-identity-authority-secret-32';

type Bearer = {
  readonly userId: string;
  readonly credentialId: string;
  readonly key: boolean;
  readonly subAccountId: string | undefined;
};

const bearer: fc.Arbitrary<Bearer> = fc.record({
  userId: fc.uuid({ version: 4 }),
  credentialId: fc.uuid({ version: 4 }),
  key: fc.boolean(),
  subAccountId: fc.option(fc.uuid({ version: 4 }), { nil: undefined }),
});

type Route = { readonly method: string; readonly path: string; readonly allowlisted: boolean };

const segment = fc.stringMatching(/^[a-z][a-zA-Z.]{0,15}$/);
const route: fc.Arbitrary<Route> = fc.oneof(
  // the one read that answers for the token's sub-account, in any method spelling and with any query
  fc.record({
    method: fc.constantFrom('GET', 'get', 'Get'),
    path: fc.option(segment, { nil: undefined }).map((q) => '/api/v1/account/balance' + (q === undefined ? '' : `?${q}=1`)),
    allowlisted: fc.constant(true),
  }),
  // the same read by another method or with a trailing slash, and any product or public API route
  fc.record({
    method: fc.constantFrom('POST', 'PUT', 'DELETE', 'PATCH'),
    path: fc.constant('/api/v1/account/balance'),
    allowlisted: fc.constant(false),
  }),
  fc.record({ method: fc.constant('GET'), path: fc.constant('/api/v1/account/balance/'), allowlisted: fc.constant(false) }),
  fc.record({
    method: fc.constantFrom('GET', 'POST', 'DELETE'),
    path: fc
      .tuple(fc.constantFrom('bank', 'trade', 'pay', 'wallet', 'identity'), segment)
      .map(([product, procedure]) => `/api/${product}/trpc/${procedure}`),
    allowlisted: fc.constant(false),
  }),
  fc.record({
    method: fc.constantFrom('GET', 'POST'),
    path: segment.map((s) => `/api/v1/${s}`),
    allowlisted: fc.constant(false),
  }),
);

afterEach(() => {
  resetEdgeAuthorityState();
});

describe('a sub-account key token at the edge', () => {
  // Catches: the sub-account route hold keyed only on a raw ifc_ key being presented, so the same key's exchanged
  // access token (same sub_account, plus kid) reaches every route; the hold widened to every sub_account token, so a
  // tab acting as a sub-account is refused; or the allowlist losing its one read (method spelling, query). Types and lint
  // can't tell which tokens or routes the hold must cover, and the example cases pin one route per token kind.
  it('is refused off the sub-account key allowlist exactly when it names a key and a sub-account', async () => {
    await fc.assert(
      fc.asyncProperty(bearer, route, async (b, r) => {
        resetEdgeAuthorityState();
        const { token } = await issueAccessToken(
          {
            userId: b.userId,
            sessionId: b.credentialId,
            ...(b.key ? { apiKeyId: b.credentialId, keyEnv: 'live' as const } : {}),
            ...(b.subAccountId === undefined ? {} : { subAccountId: b.subAccountId }),
            scopes: ['trade:read', 'bank:read'],
            tier: 'basic',
            mfa: false,
          },
          tokens,
        );
        const result = await exchangePrincipal(
          {
            authorization: `Bearer ${token}`,
            ...(b.subAccountId === undefined ? {} : { 'x-account-id': b.subAccountId }),
          },
          {
            tokens,
            edgeSecret: EDGE_SECRET,
            region: 'GB',
            identityUrl: 'http://identity.test',
            identityOwnershipSecret: AUTHORITY_SECRET,
            request: { method: r.method, path: r.path },
            fetch: async (input, init) => {
              const authority = currentAuthorityTestReply(input, init, {
                expectedUserId: b.userId,
                expectedCredentialId: b.credentialId,
              });
              if (authority) return authority;
              if (b.key && String(input).endsWith(`/internal/api-keys/${b.credentialId}`)) {
                return Response.json({ id: b.credentialId, userId: b.userId, revoked: false, accountId: b.subAccountId ?? null });
              }
              return new Response(null, { status: 404 });
            },
          },
        );
        const held = b.key && b.subAccountId !== undefined && !r.allowlisted;
        if (held) {
          expect(result.principal).toBeNull();
          expect(result.rejected).toBe('invalid');
          expect(result.headers[EDGE_PRINCIPAL_HEADER]).toBeUndefined();
        } else {
          expect(result.rejected).toBeNull();
          expect(result.principal?.sub_account).toBe(b.subAccountId);
          expect(result.headers[EDGE_PRINCIPAL_HEADER]).toBeDefined();
        }
      }),
      { numRuns: 120, includeErrorInReport: true },
    );
  });
});
