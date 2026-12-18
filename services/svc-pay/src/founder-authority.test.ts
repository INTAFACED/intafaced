import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi, afterEach, beforeEach } from 'vitest';
import { SESSION_SCOPES, type Principal } from '@intafaced/auth';
import type { Context } from '@intafaced/contracts';
import { createFounderAuthority } from './founder-authority.js';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const userId = randomUUID();
const principal: Principal = {
  userId,
  sub: userId,
  sid: randomUUID(),
  scopes: [...SESSION_SCOPES],
  mfa: true,
  tier: 'full',
  expiresAt: new Date(TEST_NOW_MS + 60000),
};
const forwardedPrincipal = { raw: JSON.stringify({ userId }), signature: `ed25519:${'A'.repeat(86)}`, region: 'ID' };
const ctx: Context = { principal, service: null, region: 'ID', requestId: randomUUID(), forwardedPrincipal };
const options = { identityUrl: 'https://identity.invalid', serviceSecret: 's'.repeat(32) };
const enabled = { status: 'enabled', userId, version: '1', changedAt: '2026-10-10T00:00:00Z' };
const response = (data: unknown) =>
  new Response(JSON.stringify({ result: { data } }), { status: 200, headers: { 'content-type': 'application/json' } });
describe('live founder merchant authority', () => {
  it('binds exact service body and forwards original signed principal', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response(enabled));
    expect(await createFounderAuthority({ s2s: undefined, ...options, fetcher })(ctx)).toBe(userId);
    const [url, init] = fetcher.mock.calls[0]!;
    expect(url).toBe('https://identity.invalid/trpc/accountControls.operatorEntitlement');
    expect(init?.method).toBe('POST');
    expect(init?.redirect).toBe('error');
    expect(init?.body).toBe(JSON.stringify({ userId }));
    expect(init?.headers).toMatchObject({
      'x-intafaced-service': 'svc-pay',
      'x-intafaced-principal': forwardedPrincipal.raw,
      'x-intafaced-principal-sig': forwardedPrincipal.signature,
      'x-intafaced-region': 'ID',
    });
  });
  it('refuses when the request carries no edge-signed principal to pass on, instead of signing one itself', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response(enabled));
    const { forwardedPrincipal: _dropped, ...unsigned } = ctx;
    await expect(createFounderAuthority({ s2s: undefined, ...options, fetcher })(unsigned)).rejects.toMatchObject({
      code: 'authority.unavailable',
    });
    expect(fetcher).not.toHaveBeenCalled();
  });
});
