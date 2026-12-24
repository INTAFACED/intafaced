import { describe, expect, it } from 'vitest';
import { serviceBodyDigest } from '@intafaced/contracts/service-auth';
import { assertIdentityApiKeyLive } from './api-key-revoked.js';

const USER = '11111111-1111-4111-8111-111111111111';
const KEY = '33333333-3333-4333-8333-333333333333';
const OTHER = '44444444-4444-4444-8444-444444444444';
const SECRET = 'edge-test-identity-ownership-secret-32';

describe('assertIdentityApiKeyLive', () => {
  it('GETs /internal/api-keys/:id with svc-edge ownership headers, never INTERNAL_SERVICE_SECRET', async () => {
    const seen: { url?: string; headers?: Headers } = {};
    await assertIdentityApiKeyLive({
      identityUrl: 'http://identity.test/',
      apiKeyId: KEY,
      userId: USER,
      identityOwnershipSecret: SECRET,
      fetch: async (input, init) => {
        seen.url = String(input);
        seen.headers = new Headers(init?.headers);
        return new Response(JSON.stringify({ id: KEY, userId: USER, revoked: false }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      },
    });
    expect(seen.url).toBe(`http://identity.test/internal/api-keys/${KEY}`);
    expect(seen.headers?.get('x-intafaced-service')).toBe('svc-edge');
    expect(seen.headers?.get('x-intafaced-service-sig')).toBeTruthy();
    expect(seen.headers?.get('x-intafaced-service-body')).toBe(serviceBodyDigest(''));
    expect(seen.headers?.get('authorization')).toBeNull();
  });

  it('404, 401, 403, mismatch, and transport cannot open as live', async () => {
    const base = {
      identityUrl: 'http://identity.test',
      apiKeyId: KEY,
      userId: USER,
      identityOwnershipSecret: SECRET,
    };
    await expect(assertIdentityApiKeyLive({ ...base, fetch: async () => new Response(null, { status: 404 }) })).rejects.toMatchObject({
      code: 'auth.api_key_denied',
    });
    await expect(assertIdentityApiKeyLive({ ...base, fetch: async () => new Response(null, { status: 401 }) })).rejects.toMatchObject({
      code: 'auth.api_key_denied',
    });
    await expect(assertIdentityApiKeyLive({ ...base, fetch: async () => new Response(null, { status: 403 }) })).rejects.toMatchObject({
      code: 'auth.api_key_denied',
    });
    await expect(
      assertIdentityApiKeyLive({
        ...base,
        fetch: async () =>
          new Response(JSON.stringify({ id: KEY, userId: OTHER, revoked: false }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
      }),
    ).rejects.toMatchObject({ code: 'auth.api_key_denied' });
    await expect(
      assertIdentityApiKeyLive({
        ...base,
        fetch: async () => {
          throw new Error('ECONNREFUSED');
        },
      }),
    ).rejects.toMatchObject({ code: 'auth.api_key_denied' });
  });
});
