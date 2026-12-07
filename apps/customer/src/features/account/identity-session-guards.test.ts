import { describe, expect, it } from 'vitest';
import { sessionIdFromToken, sessionMoreControl, sessionsFor } from './identity-session-guards';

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

describe('sessionMoreControl', () => {
  const base = { hidden: 0, expanded: false, returned: 5, limit: 50, maxLimit: 200 };
  it('then asks the server for the next page, only when the server filled the page', () => {
    expect(sessionMoreControl({ ...base, hidden: 45, expanded: true, returned: 50 })).toBe('fetch');
    expect(sessionMoreControl({ ...base, returned: 50 })).toBe('fetch');
    expect(sessionMoreControl({ ...base, returned: 12 })).toBe('none');
  });
  it('offers to fold when nothing more can be loaded, and stops at the 200 limit', () => {
    expect(sessionMoreControl({ ...base, hidden: 7, expanded: true, returned: 12 })).toBe('fold');
    expect(sessionMoreControl({ ...base, limit: 200, returned: 200, hidden: 195, expanded: true })).toBe('fold');
    expect(sessionMoreControl({ ...base, limit: 200, returned: 200 })).toBe('none');
  });
});

describe('sessionsFor', () => {
  const owner = '11111111-1111-4111-8111-111111111111';
  const seat = (n: number, createdAt: string, lastUsedAt?: string) => ({
    id: `00000000-0000-4000-8000-00000000000${n}`,
    createdAt,
    ...(lastUsedAt ? { lastUsedAt } : {}),
    revoked: false as const,
  });
  it('accepts the service order, newest use first, even when an older sign-in was used last', () => {
    const reply = {
      userId: owner,
      sessions: [
        seat(1, '2026-11-06T10:00:00.000Z', '2026-11-06T12:00:00.000Z'),
        seat(2, '2026-11-06T11:00:00.000Z', '2026-11-06T11:30:00.000Z'),
      ],
    };
    expect(sessionsFor(owner, 50).safeParse(reply).success).toBe(true);
  });
  it('refuses a reply out of last-use order', () => {
    const reply = {
      userId: owner,
      sessions: [
        seat(1, '2026-11-06T10:00:00.000Z', '2026-11-06T11:00:00.000Z'),
        seat(2, '2026-11-06T09:00:00.000Z', '2026-11-06T12:00:00.000Z'),
      ],
    };
    expect(sessionsFor(owner, 50).safeParse(reply).success).toBe(false);
  });
  it('without last use, keeps the sign-in order check', () => {
    const reply = { userId: owner, sessions: [seat(1, '2026-11-06T09:00:00.000Z'), seat(2, '2026-11-06T10:00:00.000Z')] };
    expect(sessionsFor(owner, 50).safeParse(reply).success).toBe(false);
  });
});
