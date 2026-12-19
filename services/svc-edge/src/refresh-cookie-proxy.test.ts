import { describe, expect, it } from 'vitest';
import { prepareUpstreamRequestHeaders, refuseCookieCsrf } from './refresh-cookie-proxy.js';

describe('refresh cookie at the edge', () => {
  it("forwards Cookie to passkey verify, so identity sees the browser's trusted-device cookie (#10103)", () => {
    const headersIn = { cookie: 'ifc_dk=device-key-0123456789abcdef', accept: 'application/json' };
    expect(prepareUpstreamRequestHeaders('/api/identity/trpc/webauthn.authVerify', headersIn).cookie).toBe(
      'ifc_dk=device-key-0123456789abcdef',
    );
    expect(prepareUpstreamRequestHeaders('/api/identity/trpc/webauthn.authOptions', headersIn).cookie).toBeUndefined();
    expect(
      refuseCookieCsrf({
        method: 'POST',
        pathname: '/api/identity/trpc/webauthn.authVerify',
        headers: { cookie: 'ifc_rt=secret', origin: 'http://localhost:9999' },
        allowedOrigins: ['https://app.example.com'],
      }),
    ).toEqual({ code: 'edge.origin_not_allowed' });
  });
});
