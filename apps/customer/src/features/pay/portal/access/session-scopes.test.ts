import { describe, expect, it } from 'vitest';
import { scopesOfAccessToken } from './session-scopes';

const token = (payload: unknown) =>
  `${btoa('{"alg":"HS256"}')}.${btoa(JSON.stringify(payload)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}.sig`;

describe('the scopes a session carries', () => {
  it('reads them from the access token', () => {
    expect([...scopesOfAccessToken(token({ sub: 'u', scopes: ['pay:read', 'pay:write'] }))!]).toEqual(['pay:read', 'pay:write']);
  });
  it('holds nothing when the token cannot be read', () => {
    for (const bad of [undefined, null, '', 'portal-test-only', 'a.b.c', token({ sub: 'u' }), token({ scopes: 'pay:refund' })])
      expect(scopesOfAccessToken(bad as string | null | undefined), String(bad)).toBeNull();
  });
});
