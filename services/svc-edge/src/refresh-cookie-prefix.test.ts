import { describe, expect, it } from 'vitest';
import { forwardUpstreamResponseHeaders, isRefreshCookieRoute, prepareUpstreamRequestHeaders } from './refresh-cookie-proxy.js';

function upstreamHeaders(lines: string[]) {
  return {
    get(name: string) {
      if (name === 'content-type') return 'application/json';
      if (name === 'set-cookie') return lines[0] ?? null;
      return null;
    },
    getSetCookie: () => lines,
  };
}

// The refresh cookie belongs to svc-identity alone; another upstream serving its own `auth.*` procedures
// (svc-dex's `auth.challenge`) never receives the caller's Cookie and never sets one.
describe('refresh cookie proxy only matches /api/identity auth routes', () => {
  it('does not forward Cookie or Set-Cookie on non-identity upstreams', () => {
    expect.soft(isRefreshCookieRoute('/api/dex/trpc/auth.refresh')).toBe(false);

    const reqHeaders = prepareUpstreamRequestHeaders('/api/dex/trpc/auth.refresh', {
      cookie: 'ifc_rt=secret',
      accept: 'application/json',
    });
    expect.soft(reqHeaders.cookie).toBeUndefined();

    const authResp = forwardUpstreamResponseHeaders(
      '/api/dex/trpc/auth.login',
      upstreamHeaders(['ifc_rt=planted; HttpOnly; SameSite=Strict; Path=/trpc/auth.refresh']),
    );
    expect.soft(authResp['set-cookie']).toBeUndefined();

    const passkeyResp = forwardUpstreamResponseHeaders(
      '/api/dex/trpc/webauthn.authVerify',
      upstreamHeaders(['ifc_rt=planted; HttpOnly; SameSite=Strict; Path=/trpc/auth.refresh']),
    );
    expect.soft(passkeyResp['set-cookie']).toBeUndefined();
  });

  it('still forwards both on the identity routes', () => {
    expect(isRefreshCookieRoute('/api/identity/trpc/auth.refresh?batch=1')).toBe(true);
    expect(prepareUpstreamRequestHeaders('/api/identity/trpc/auth.refresh', { cookie: 'ifc_rt=secret' }).cookie).toBe('ifc_rt=secret');
    expect(
      forwardUpstreamResponseHeaders(
        '/api/identity/trpc/webauthn.authVerify',
        upstreamHeaders(['ifc_rt=s; HttpOnly; SameSite=Strict; Path=/trpc/auth.refresh']),
      )['set-cookie'],
    ).toBe('ifc_rt=s; HttpOnly; SameSite=Strict; Path=/api/identity/trpc/auth.refresh');
  });
});
