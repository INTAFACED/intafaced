import { describe, expect, it } from 'vitest';
import { assertIdentitySessionPasskey } from './session-passkey.js';

const USER = '11111111-1111-4111-8111-111111111111';
const VERIFIED = '2026-08-25T00:00:00.000Z';

describe('assertIdentitySessionPasskey', () => {
  const options = {
    identityUrl: 'http://identity.test',
    userId: USER,
    identityOwnershipSecret: 'ws-test-identity-ownership-secret-32',
  };

  it('tRPC envelope for a different user does not keep the stream open', async () => {
    const other = '99999999-9999-4999-8999-999999999999';
    await expect(
      assertIdentitySessionPasskey({
        s2s: undefined,
        ...options,
        fetch: async () =>
          new Response(
            JSON.stringify({
              result: { data: { json: { userId: other, lastVerifiedAt: VERIFIED } } },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
      }),
    ).rejects.toMatchObject({ code: 'auth.passkey_verify_unavailable' });
  });

  it('tRPC envelope for the requested user with an honest passkey keeps the stream open', async () => {
    await expect(
      assertIdentitySessionPasskey({
        s2s: undefined,
        ...options,
        fetch: async () =>
          new Response(
            JSON.stringify({
              result: { data: { json: { userId: USER, lastVerifiedAt: VERIFIED } } },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
      }),
    ).resolves.toBeUndefined();
  });

  it('missing userId on the request refuses', async () => {
    await expect(
      assertIdentitySessionPasskey({
        s2s: undefined,
        ...options,
        userId: '   ',
        fetch: async () =>
          new Response(JSON.stringify({ userId: USER, lastVerifiedAt: VERIFIED }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
      }),
    ).rejects.toMatchObject({ code: 'auth.passkey_verify_unavailable' });
  });
});
