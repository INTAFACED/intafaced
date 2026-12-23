import { describe, expect, it } from 'vitest';
import { sessionIdFromToken } from './identity-session-guards';

const SID = '22222222-2222-4222-8222-222222222222';
const b64 = (value: object) => btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const token = (claims: object) => `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(claims)}.signature`;

describe('sessionIdFromToken', () => {
  it('reads the session id from the sign-in token', () => {
    expect(sessionIdFromToken(token({ sid: SID, sub: 'x' }))).toBe(SID);
  });
  it('gives null, never a guess, when the token has no usable session id', () => {
    expect(sessionIdFromToken(token({ sub: 'x' }))).toBeNull();
    expect(sessionIdFromToken(token({ sid: 'not-a-uuid' }))).toBeNull();
    expect(sessionIdFromToken('opaque-token')).toBeNull();
    expect(sessionIdFromToken('a.%%%.c')).toBeNull();
    expect(sessionIdFromToken(undefined)).toBeNull();
  });
});
