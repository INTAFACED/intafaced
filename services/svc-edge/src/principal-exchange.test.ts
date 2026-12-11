import { describe, expect, it } from 'vitest';
import { issueAccessToken, type TokenConfig } from '@intafaced/auth';
import { EDGE_PRINCIPAL_HEADER } from '@intafaced/contracts';
import { exchangePrincipal } from './principal-exchange.js';
import { currentAuthorityTestReply } from './test-current-authority.js';

const tokens: TokenConfig = {
  secret: 'edge-test-jwt-signing-secret-32-chars',
  issuer: 'intafaced',
  audience: 'intafaced',
  accessTtlSeconds: 900,
};

const EDGE_SECRET = 'edge-test-principal-secret-32-chars!';
const USER = '11111111-1111-4111-8111-111111111111';
const SESSION = '22222222-2222-4222-8222-222222222222';

const AUTHORITY_SECRET = 'edge-test-identity-authority-secret-32';
const options = {
  tokens,
  edgeSecret: EDGE_SECRET,
  region: 'GB',
  identityUrl: 'http://identity.test',
  identityOwnershipSecret: AUTHORITY_SECRET,
  fetch: async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) =>
    currentAuthorityTestReply(input, init, { expectedUserId: USER, expectedCredentialId: SESSION }) ?? new Response(null, { status: 404 }),
};





describe('API key bearers (ifc_…) exchange into access JWTs', () => {

  it('calls identity exchange and signs a principal from the returned JWT', async () => {
    const { token: accessToken } = await issueAccessToken(
      { userId: USER, sessionId: SESSION, scopes: ['trade:read'], tier: 'basic', mfa: false },
      tokens,
    );

    const fetchMock: typeof fetch = async (input, init) => {
      const authority = currentAuthorityTestReply(input, init, { expectedUserId: USER, expectedCredentialId: SESSION });
      if (authority) return authority;
      expect(String(input)).toContain('/trpc/apiKeys.exchange');
      expect(init?.method).toBe('POST');
      const body = JSON.parse(String(init?.body));
      expect(body).toEqual({ key: 'ifc_live_secret_key' });
      return new Response(JSON.stringify({ result: { data: { json: { accessToken } } } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };

    const result = await exchangePrincipal(
      { authorization: 'Bearer ifc_live_secret_key' },
      { ...options, identityUrl: 'http://identity.test', fetch: fetchMock },
    );

    expect(result.rejected).toBeNull();
    expect(result.principal?.userId).toBe(USER);
    expect(result.principal?.scopes).toEqual(['trade:read']);
    expect(result.headers[EDGE_PRINCIPAL_HEADER]).toBeDefined();
    expect(result.headers.authorization).toBeUndefined();
  });




});
