import { describe, expect, it } from 'vitest';
import { serviceBodyDigest } from '@intafaced/contracts';
import { assertIdentitySessionPasskey } from './session-passkey.js';

const USER = '11111111-1111-4111-8111-111111111111';
const VERIFIED = '2026-08-25T00:00:00.000Z';

describe('assertIdentitySessionPasskey', () => {
  const options = {
    identityUrl: 'http://identity.test',
    userId: USER,
    identityOwnershipSecret: 'edge-test-identity-ownership-secret-32',
  };

  it('GETs /internal/account/:userId with svc-edge ownership headers, never INTERNAL_SERVICE_SECRET', async () => {
    const seen: { url?: string; headers?: Headers; method?: string; body?: unknown } = {};
    await expect(
      assertIdentitySessionPasskey({
        ...options,
        identityUrl: 'http://identity.test/',
        fetch: async (input, init) => {
          seen.url = String(input);
          seen.headers = new Headers(init?.headers);
          seen.method = init?.method;
          seen.body = init?.body;
          return new Response(JSON.stringify({ userId: USER, lastVerifiedAt: VERIFIED }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        },
      }),
    ).resolves.toBeUndefined();
    expect(seen.url).toBe(`http://identity.test/internal/account/${USER}`);
    expect(seen.method).toBe('GET');
    expect(seen.body).toBeUndefined();
    expect(seen.headers?.get('x-intafaced-service')).toBe('svc-edge');
    expect(seen.headers?.get('x-intafaced-service-sig')).toBeTruthy();
    expect(seen.headers?.get('x-intafaced-service-body')).toBe(serviceBodyDigest(''));
    expect(seen.headers?.get('authorization')).toBeNull();
  });
});
