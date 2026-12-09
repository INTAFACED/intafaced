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
const ACC = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

const options = {
  tokens,
  edgeSecret: EDGE_SECRET,
  region: 'GB',
  identityUrl: 'http://identity.test',
  identityOwnershipSecret: 'edge-test-identity-authority-secret-32',
};

async function accessToken(subAccountId?: string): Promise<string> {
  const issued = await issueAccessToken(
    { userId: USER, sessionId: SESSION, scopes: ['trade:read'], tier: 'basic', mfa: false, ...(subAccountId ? { subAccountId } : {}) },
    tokens,
  );
  return issued.token;
}

/** `accountId` is what identity's account exchange echoes; the token carries it as `sub_account` unless `unbound`. */
function fetchOk(opts: { accountId?: string; expectPath?: string; expectAccount?: string; unbound?: boolean }): typeof fetch {
  return async (input, init) => {
    const authority = currentAuthorityTestReply(input, init, { expectedUserId: USER, expectedCredentialId: SESSION });
    if (authority) return authority;
    if (opts.expectPath) expect(String(input)).toContain(opts.expectPath);
    const body = JSON.parse(String(init?.body)) as { key?: string; accountId?: string };
    if (opts.expectAccount !== undefined) expect(body.accountId).toBe(opts.expectAccount);
    const token = await accessToken(opts.unbound ? undefined : opts.accountId);
    const json: Record<string, unknown> = { accessToken: token };
    if (opts.accountId) json.accountId = opts.accountId;
    return new Response(JSON.stringify({ result: { data: { json } } }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
}

describe('API key account bind at the session door', () => {
  it('matching account on any other route refuses: the key reaches only its sub-account (J-developer-15 #1)', async () => {
    for (const request of [{ method: 'GET', path: '/api/v1/orders/open' }, undefined]) {
      const result = await exchangePrincipal(
        { authorization: 'Bearer ifc_bound', 'x-account-id': ACC },
        { ...options, ...(request ? { request } : {}), fetch: fetchOk({ accountId: ACC, expectAccount: ACC }) },
      );
      expect(result.rejected).toBe('invalid');
      expect(result.apiKeyRefusal?.code).toBe('edge.api_key_denied');
      expect(result.principal).toBeNull();
      expect(result.headers[EDGE_PRINCIPAL_HEADER]).toBeUndefined();
    }
  });
});
