import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import type { CurrentAuthorityInput } from '@intafaced/contracts';
import { readEdgeAuthority as readAuthority, resetEdgeAuthorityState } from './live-authority.js';
import { exchangePrincipal } from './principal-exchange.js';

const userId = '11111111-1111-4111-8111-111111111111',
  sessionId = '22222222-2222-4222-8222-222222222222',
  keyId = '33333333-3333-4333-8333-333333333333';
const tokens = { secret: 'synthetic-edge-jwt-secret-long-enough', issuer: 'intafaced', audience: 'intafaced.api', accessTtlSeconds: 900 };
const secret = 'synthetic-edge-private-read-secret-long-enough';
const base = {
  tokens,
  edgeSecret: 'synthetic-edge-principal-key-long-enough',
  region: 'DE',
  identityUrl: 'http://identity.test',
  identityOwnershipSecret: secret,
};
const subject: CurrentAuthorityInput = { userId, credential: { kind: 'session', sessionId } };
const eligible = (input = subject) => {
  const checkedAt = new Date('2026-06-01T00:00:00.000Z');
  return {
    status: 'eligible',
    subject: input,
    checkedAt: checkedAt.toISOString(),
    leaseExpiresAt: new Date(checkedAt.getTime() + 4000).toISOString(),
    account: { userId: input.userId, status: 'active', kycTier: 'none' },
    credential: {
      kind: input.credential.kind,
      ownership: {
        id: input.credential.kind === 'session' ? input.credential.sessionId : input.credential.apiKeyId,
        userId: input.userId,
        revoked: false,
      },
    },
    subAccount: null,
    version: '0',
  };
};
async function bearer(apiKeyId?: string) {
  const issued = await issueAccessToken(
    { userId, sessionId, scopes: ['identity:read', 'ops:read', 'ops:write'], mfa: true, tier: 'full', ...(apiKeyId ? { apiKeyId } : {}) },
    tokens,
  );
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
const readEdgeAuthority = async (...args: Parameters<typeof readAuthority>) => {
  const read = await readAuthority(...args);
  return read.status === 'eligible' ? read.proof : read.status;
};

describe('HTTP perimeter current identity authority', () => {
  it('refuses session and key JWTs before any identity read when the ownership secret is blank', async () => {
    for (const key of [undefined, keyId]) {
      const { token } = await bearer(key);
      for (const blank of [undefined, '', ' ', ' '.repeat(32), '\t\n'.repeat(32)]) {
        const fetcher = vi.fn<typeof fetch>(async () => Response.json({ result: { data: eligible() } }));
        const result = await exchangePrincipal(
          { authorization: `Bearer ${token}` },
          { ...base, identityOwnershipSecret: blank, fetch: fetcher },
        );
        expect(result.principal).toBeNull();
        expect(result.rejected).toBe('invalid');
        expect(fetcher).not.toHaveBeenCalled();
      }
    }
  });
  it('rejects revoked, stale, wrapped, foreign-subject or malformed proofs without positive caching', async () => {
    const { principal } = await bearer();
    for (const proof of [
      { status: 'denied', subject, checkedAt: new Date('2026-06-01T00:00:00.000Z').toISOString(), code: 'auth.credential_revoked' },
      eligible({ userId: keyId, credential: { kind: 'session', sessionId } }),
    ])
      expect(await readEdgeAuthority(principal, { ...base, fetch: async () => Response.json({ result: { data: proof } }) })).toBe(
        'refused',
      );
    for (const proof of [
      { json: eligible() },
      { status: 'eligible' },
      { ...eligible(), checkedAt: '2020-01-01T00:00:00.000Z', leaseExpiresAt: '2020-01-01T00:00:05.000Z' },
    ])
      expect(await readEdgeAuthority(principal, { ...base, fetch: async () => Response.json({ result: { data: proof } }) })).toBe(
        'unavailable',
      );
    let active = true;
    const fetcher: typeof fetch = async () =>
      Response.json({
        result: {
          data: active
            ? eligible()
            : { status: 'denied', subject, checkedAt: new Date('2026-06-01T00:00:00.000Z').toISOString(), code: 'auth.account_frozen' },
        },
      });
    expect(await readEdgeAuthority(principal, { ...base, fetch: fetcher })).toMatchObject({ status: 'eligible' });
    active = false;
    expect(await readEdgeAuthority(principal, { ...base, fetch: fetcher })).toBe('refused');
  });
  it('bounds both stuck transport and stuck response bodies even if abort is ignored', async () => {
    const { principal } = await bearer();
    vi.useFakeTimers();
    for (const fetcher of [
      async () => new Promise<Response>(() => {}),
      async () => ({ ok: true, json: () => new Promise(() => {}) }) as Response,
    ]) {
      const pending = readEdgeAuthority(principal, { ...base, fetch: fetcher });
      await vi.advanceTimersByTimeAsync(3001);
      expect(await pending).toBe('unavailable');
    }
  });
  it('preserves actual API-key IP/origin/account/expiry and server-resolved product restrictions', async () => {
    const { token, principal } = await bearer(keyId);
    const keyed: CurrentAuthorityInput = { userId, credential: { kind: 'api_key', apiKeyId: keyId } };
    const metadata = {
      id: keyId,
      userId,
      revoked: false,
      ipAllowlist: ['203.0.113.8'],
      originAllowlist: ['https://join.example'],
      productScopes: ['trade'],
      expiresAt: '2099-01-01T00:00:00.000Z',
    };
    const fetcher: typeof fetch = async (url) =>
      Response.json(String(url).includes('/trpc/') ? { result: { data: eligible(keyed) } } : metadata);
    const policy = { ...base, clientIp: '203.0.113.8', origin: 'https://join.example', product: 'trade', fetch: fetcher };
    expect(await readEdgeAuthority(principal, policy)).toMatchObject({ status: 'eligible' });
    for (const wrong of [{ clientIp: '192.0.2.1' }, { origin: 'https://foreign.example' }, { product: 'pay' }])
      expect(await readEdgeAuthority(principal, { ...policy, ...wrong })).toBe('refused');
    expect(
      (
        await exchangePrincipal(
          { authorization: `Bearer ${token}`, 'x-product': 'trade', origin: 'https://join.example' },
          { ...policy, resolvedProduct: 'pay' },
        )
      ).principal,
    ).toBeNull();
    for (const altered of [
      { ...metadata, revoked: true },
      { ...metadata, accountId: sessionId },
      { ...metadata, expiresAt: new Date(0).toISOString() },
    ])
      expect(
        await readEdgeAuthority(principal, {
          ...policy,
          fetch: async (url) => Response.json(String(url).includes('/trpc/') ? { result: { data: eligible(keyed) } } : altered),
        }),
      ).toBe('refused');
  });

  it('shares the positive authority cache across routes with different timeoutMs and still bounds shorter concurrent timeouts', async () => {
    const { principal } = await bearer();
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({ result: { data: eligible() } }));
    const first = await readEdgeAuthority(principal, { ...base, timeoutMs: 3000, positiveCacheMs: 1000, fetch: fetcher });
    const second = await readEdgeAuthority(principal, { ...base, timeoutMs: 1200, positiveCacheMs: 1000, fetch: fetcher });
    expect(first).toMatchObject({ status: 'eligible' });
    expect(second).toMatchObject({ status: 'eligible' });
    expect(fetcher).toHaveBeenCalledTimes(1);

    resetEdgeAuthorityState();
    vi.useFakeTimers();
    let release!: (res: Response) => void;
    const slowFetch = vi.fn<typeof fetch>(() => new Promise<Response>((resolve) => (release = resolve)));
    const longCall = readEdgeAuthority(principal, { ...base, timeoutMs: 3000, positiveCacheMs: 1000, fetch: slowFetch });
    const shortCall = readEdgeAuthority(principal, { ...base, timeoutMs: 500, positiveCacheMs: 1000, fetch: slowFetch });
    expect(slowFetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(501);
    expect(await shortCall).toBe('unavailable');
    release(Response.json({ result: { data: eligible() } }));
    expect(await longCall).toMatchObject({ status: 'eligible' });
  });
});
