import { afterEach, describe, expect, it } from 'vitest';
import { issueAccessToken, type TokenConfig } from '@intafaced/auth';
import { EDGE_PRINCIPAL_HEADER } from '@intafaced/contracts';
import { resetEdgeAuthorityState } from './live-authority.js';
import { exchangePrincipal } from './principal-exchange.js';
import { currentAuthorityTestReply } from './test-current-authority.js';

const tokens: TokenConfig = {
  secret: 'edge-test-jwt-signing-secret-32-chars',
  issuer: 'intafaced',
  audience: 'intafaced',
  accessTtlSeconds: 900,
};
const EDGE_SECRET = 'edge-test-principal-secret-32-chars!';
const AUTHORITY_SECRET = 'edge-test-identity-authority-secret-32';
const USER = '11111111-1111-4111-8111-111111111111';
const KEY_ID = '33333333-3333-4333-8333-333333333333';
const SUB_ACCOUNT = '55555555-5555-4555-8555-555555555555';

afterEach(() => {
  resetEdgeAuthorityState();
});

describe('sub-account-bound API key exchanged JWT route restriction', () => {
  it('refuses an exchanged sub-account key JWT on routes that do not read sub_account', async () => {
    const { token } = await issueAccessToken(
      {
        userId: USER,
        sessionId: KEY_ID,
        apiKeyId: KEY_ID,
        keyEnv: 'live',
        subAccountId: SUB_ACCOUNT,
        scopes: ['trade:read', 'bank:read'],
        tier: 'basic',
        mfa: false,
      },
      tokens,
    );

    const result = await exchangePrincipal(
      { authorization: `Bearer ${token}`, 'x-account-id': SUB_ACCOUNT },
      {
        tokens,
        edgeSecret: EDGE_SECRET,
        region: 'GB',
        identityUrl: 'http://identity.test',
        identityOwnershipSecret: AUTHORITY_SECRET,
        resolvedProduct: 'bank',
        request: { method: 'GET', path: '/api/bank/trpc/spaces.list' },
        fetch: async (input, init) => {
          const authority = currentAuthorityTestReply(input, init, {
            expectedUserId: USER,
            expectedCredentialId: KEY_ID,
          });
          if (authority) return authority;
          if (String(input).endsWith(`/internal/api-keys/${KEY_ID}`)) {
            return Response.json({ id: KEY_ID, userId: USER, revoked: false, accountId: SUB_ACCOUNT });
          }
          return new Response(null, { status: 404 });
        },
      },
    );

    expect(result.principal).toBeNull();
    expect(result.rejected).toBe('invalid');
    expect(result.headers[EDGE_PRINCIPAL_HEADER]).toBeUndefined();
  });

  it('lets the same token through on the route that reads its sub_account', async () => {
    const { token } = await issueAccessToken(
      {
        userId: USER,
        sessionId: KEY_ID,
        apiKeyId: KEY_ID,
        keyEnv: 'live',
        subAccountId: SUB_ACCOUNT,
        scopes: ['trade:read', 'bank:read'],
        tier: 'basic',
        mfa: false,
      },
      tokens,
    );

    const result = await exchangePrincipal(
      { authorization: `Bearer ${token}`, 'x-account-id': SUB_ACCOUNT },
      {
        tokens,
        edgeSecret: EDGE_SECRET,
        region: 'GB',
        identityUrl: 'http://identity.test',
        identityOwnershipSecret: AUTHORITY_SECRET,
        resolvedProduct: 'bank',
        request: { method: 'GET', path: '/api/v1/account/balance' },
        fetch: async (input, init) => {
          const authority = currentAuthorityTestReply(input, init, {
            expectedUserId: USER,
            expectedCredentialId: KEY_ID,
          });
          if (authority) return authority;
          if (String(input).endsWith(`/internal/api-keys/${KEY_ID}`)) {
            return Response.json({ id: KEY_ID, userId: USER, revoked: false, accountId: SUB_ACCOUNT });
          }
          return new Response(null, { status: 404 });
        },
      },
    );

    expect(result.rejected).toBeNull();
    expect(result.principal?.sub_account).toBe(SUB_ACCOUNT);
    expect(result.headers[EDGE_PRINCIPAL_HEADER]).toBeDefined();
  });
});

describe('sub-account session (no key) is not held to the key allowlist', () => {
  it('lets a sub-account session token with no apiKeyId reach a non-balance route', async () => {
    const SESSION = '44444444-4444-4444-8444-444444444444';
    const { token } = await issueAccessToken(
      {
        userId: USER,
        sessionId: SESSION,
        subAccountId: SUB_ACCOUNT,
        scopes: ['trade:read', 'bank:read'],
        tier: 'basic',
        mfa: false,
      },
      tokens,
    );

    const result = await exchangePrincipal(
      { authorization: `Bearer ${token}`, 'x-account-id': SUB_ACCOUNT },
      {
        tokens,
        edgeSecret: EDGE_SECRET,
        region: 'GB',
        identityUrl: 'http://identity.test',
        identityOwnershipSecret: AUTHORITY_SECRET,
        resolvedProduct: 'bank',
        request: { method: 'GET', path: '/api/bank/trpc/spaces.list' },
        fetch: async (input, init) =>
          currentAuthorityTestReply(input, init, { expectedUserId: USER, expectedCredentialId: SESSION }) ??
          new Response(null, { status: 404 }),
      },
    );

    expect(result.rejected).toBeNull();
    expect(result.principal?.sub_account).toBe(SUB_ACCOUNT);
    expect(result.principal?.kid).toBeUndefined();
    expect(result.headers[EDGE_PRINCIPAL_HEADER]).toBeDefined();
  });
});
