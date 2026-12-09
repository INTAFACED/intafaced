import { describe, expect, it } from 'vitest';
import { serviceBodyDigest } from '@intafaced/contracts';
import { assertIdentityUserActive } from './identity-user-status.js';

const USER = '11111111-1111-4111-8111-111111111111';
const SECRET = 'edge-test-identity-ownership-secret-32';

function account(status: string, userId = USER) {
  return { userId, status, kycTier: 'none' as const };
}

describe('assertIdentityUserActive', () => {
  it('GETs /internal/account/:userId with svc-edge ownership headers, never INTERNAL_SERVICE_SECRET', async () => {
    const seen: { url?: string; headers?: Headers } = {};
    await assertIdentityUserActive({
      identityUrl: 'http://identity.test/',
      userId: USER,
      identityOwnershipSecret: SECRET,
      fetch: async (input, init) => {
        seen.url = String(input);
        seen.headers = new Headers(init?.headers);
        return new Response(JSON.stringify(account('active')), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      },
    });
    expect(seen.url).toBe(`http://identity.test/internal/account/${USER}`);
    expect(seen.headers?.get('x-intafaced-service')).toBe('svc-edge');
    expect(seen.headers?.get('x-intafaced-service-sig')).toBeTruthy();
    expect(seen.headers?.get('x-intafaced-service-body')).toBe(serviceBodyDigest(''));
    expect(seen.headers?.get('authorization')).toBeNull();
    expect(seen.url).not.toMatch(/INTERNAL_SERVICE_SECRET|05_Web_Front/i);
  });
});
