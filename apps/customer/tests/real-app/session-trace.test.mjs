import { expect, test } from 'vitest';
import { refusalCode, tokenChangeLine, tokenSession, traceLine } from './session-trace.mjs';

const jwt = (claims) => `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`;
const S1 = jwt({ sub: 'u', sid: '11111111-aaaa-4bbb-8ccc-000000000001' });
const S2 = jwt({ sub: 'u', sid: '22222222-aaaa-4bbb-8ccc-000000000002' });

test('a token names only the first 8 characters of its session, never itself', () => {
  expect(tokenSession(S1)).toBe('11111111');
  expect(tokenSession(undefined)).toBe('none');
  expect(tokenSession('not-a-jwt')).toBe('unreadable');
  expect(tokenSession(jwt({ sub: 'u' }))).toBe('unnamed');
});

test('a refusal code is read where the app reads it', () => {
  expect(refusalCode({ error: { data: { intafacedCode: 'auth.session_invalid', code: 'UNAUTHORIZED' } } })).toBe('auth.session_invalid');
  expect(refusalCode({ error: { data: { code: 'UNAUTHORIZED' } } })).toBe('UNAUTHORIZED');
  expect(refusalCode(undefined)).toBe('-');
});

test('a 401 names the session its token carried and its request id', () => {
  const text = JSON.stringify({ error: { message: 'Sign in first', data: { code: 'UNAUTHORIZED', httpStatus: 401 } } });
  const line = traceLine({
    at: 712,
    page: '/uc/safe',
    path: '/api/identity/trpc/totp.status',
    status: 401,
    authorization: `Bearer ${S2}`,
    text,
    requestId: 'req-9',
  });
  expect(line).toBe('+712ms /uc/safe /api/identity/trpc/totp.status 401 UNAUTHORIZED sent:22222222 id:req-9');
  expect(line).not.toContain(S2);
});

test('a refresh names the session it answered, and a refused one its code', () => {
  const ok = traceLine({
    at: 30,
    page: '/uc/safe',
    path: '/api/identity/trpc/auth.refresh',
    status: 200,
    text: JSON.stringify({ result: { data: { json: { accessToken: S2, userId: 'u' } } } }),
  });
  expect(ok).toBe('+30ms /uc/safe /api/identity/trpc/auth.refresh 200 - sent:none got:22222222 id:-');
  expect(ok).not.toContain(S2);
  const refused = traceLine({
    at: 31,
    page: '/uc/safe',
    path: '/api/identity/trpc/auth.refresh',
    status: 401,
    text: JSON.stringify({ error: { data: { intafacedCode: 'auth.session_invalid' } } }),
  });
  expect(refused).toBe('+31ms /uc/safe /api/identity/trpc/auth.refresh 401 auth.session_invalid sent:none id:-');
});

test('any other answer is not kept', () => {
  expect(traceLine({ at: 1, page: '/', path: '/api/bank/trpc/business.list', status: 200, text: '{}' })).toBe(null);
  expect(traceLine({ at: 1, page: '/', path: '/api/bank/trpc/business.list', status: 403, text: '{}' })).toBe(null);
});

test('a token the page takes up without its own refresh is named, from which session to which', () => {
  expect(tokenChangeLine({ at: 905, page: '/uc/safe', path: '/api/bank/trpc/business.list', before: '907dcf57', now: '1a2b3c4d' })).toBe(
    '+905ms /uc/safe /api/bank/trpc/business.list token 907dcf57->1a2b3c4d',
  );
  expect(tokenChangeLine({ at: 1, page: '/uc/safe', path: '/api/bank/trpc/business.list', before: '907dcf57', now: '907dcf57' })).toBe(
    null,
  );
});
