import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import type { CurrentAuthorityInput } from '@intafaced/contracts';
import { authorityTimeoutFor } from './authority-timeout.js';
import { readEdgeAuthority, resetEdgeAuthorityState } from './live-authority.js';
import { exchangePrincipal } from './principal-exchange.js';

const userId = '11111111-1111-4111-8111-111111111111';
const sessionA = '22222222-2222-4222-8222-222222222222';
const tokens = { secret: 'synthetic-edge-jwt-secret-long-enough', issuer: 'intafaced', audience: 'intafaced.api', accessTtlSeconds: 900 };
const base = {
  tokens,
  edgeSecret: 'synthetic-edge-principal-key-long-enough',
  region: 'DE',
  identityUrl: 'http://identity.test',
  identityOwnershipSecret: 'synthetic-edge-private-read-secret-long-enough',
};

const eligible = (sessionId: string) => {
  const subject: CurrentAuthorityInput = { userId, credential: { kind: 'session', sessionId } };
  const now = new Date(Number(vi.getMockedSystemTime() ?? Date.parse('2026-06-01T00:00:00.000Z')));
  return {
    status: 'eligible',
    subject,
    checkedAt: now.toISOString(),
    leaseExpiresAt: new Date(now.getTime() + 4000).toISOString(),
    account: { userId, status: 'active', kycTier: 'none' },
    credential: { kind: 'session', ownership: { id: sessionId, userId, revoked: false } },
    subAccount: null,
    version: '0',
  };
};
const denied = (sessionId: string) => ({
  status: 'denied',
  subject: { userId, credential: { kind: 'session', sessionId } },
  checkedAt: new Date('2026-06-01T00:00:00.000Z').toISOString(),
  code: 'auth.credential_revoked',
});
async function session(sessionId = sessionA) {
  const issued = await issueAccessToken({ userId, sessionId, scopes: ['identity:read'], mfa: true, tier: 'full' }, tokens);
  return { token: issued.token, principal: await verifyAccessToken(issued.token, tokens) };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-06-01T00:00:00.000Z'));
});
afterEach(() => {
  vi.useRealTimers();
  resetEdgeAuthorityState();
});

describe('identity cannot be asked: never anonymous, never a sign-out', () => {
  it.each([500, 502, 503, 408, 429])('maps identity HTTP %i to unavailable', async (status) => {
    const { token } = await session();
    const result = await exchangePrincipal(
      { authorization: `Bearer ${token}` },
      { ...base, fetch: async () => new Response('x', { status }) },
    );
    expect(result.rejected).toBe('unavailable');
    expect(result.principal).toBeNull();
  });
});

describe('single flight per session', () => {
  it('bypasses a cached positive read when the caller asks for positiveCacheMs: 0', async () => {
    const { principal } = await session();
    let revoked = false;
    let calls = 0;
    const fetcher: typeof fetch = async () => {
      calls += 1;
      return Response.json({ result: { data: revoked ? denied(sessionA) : eligible(sessionA) } });
    };
    expect((await readEdgeAuthority(principal, { ...base, fetch: fetcher, positiveCacheMs: 1000 })).status).toBe('eligible');
    revoked = true;
    expect((await readEdgeAuthority(principal, { ...base, fetch: fetcher, positiveCacheMs: 0 })).status).toBe('refused');
    expect(calls).toBe(2);
  });
});

describe('timeouts', () => {
  const env = { EDGE_AUTHORITY_STRICT_TIMEOUT_MS: 3000, EDGE_AUTHORITY_READ_TIMEOUT_MS: 8000 };

  it('keeps an eligible answer that arrives at 6 s under the 8 s read cap', async () => {
    const { principal } = await session();
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'performance'] });
    let answer: ((response: Response) => void) | undefined;
    const pending = readEdgeAuthority(principal, {
      ...base,
      timeoutMs: authorityTimeoutFor('GET', 'support', env),
      fetch: () =>
        new Promise<Response>((resolve) => {
          answer = resolve;
        }),
    });
    await vi.advanceTimersByTimeAsync(6000);
    answer?.(Response.json({ result: { data: eligible(sessionA) } }));
    expect((await pending).status).toBe('eligible');
  });

  it('still gives up on a strict read whose eligible answer arrives after its 3 s cap', async () => {
    const { principal } = await session();
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'performance'] });
    let answer: ((response: Response) => void) | undefined;
    const pending = readEdgeAuthority(principal, {
      ...base,
      timeoutMs: authorityTimeoutFor('GET', 'pay', env),
      fetch: () =>
        new Promise<Response>((resolve) => {
          answer = resolve;
        }),
    });
    await vi.advanceTimersByTimeAsync(3500);
    answer?.(Response.json({ result: { data: eligible(sessionA) } }));
    expect((await pending).status).toBe('unavailable');
  });
});
