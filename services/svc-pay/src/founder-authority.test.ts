import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { SESSION_SCOPES, type Principal } from '@intafaced/auth';
import type { Context } from '@intafaced/contracts';
import { verifyServiceRequest } from '@intafaced/contracts/service-auth-http';
import { createServiceSigner, createServiceVerifier, type Keyring } from '@intafaced/contracts/service-keys';
import { createFounderAuthority } from './founder-authority.js';

const userId = randomUUID();
const principal: Principal = {
  userId,
  sub: userId,
  sid: randomUUID(),
  scopes: [...SESSION_SCOPES],
  mfa: true,
  tier: 'full',
  expiresAt: new Date(Date.now() + 60000),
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
  it('refuses unavailable, disabled, malformed and mismatched live authority', async () => {
    for (const data of [
      { status: 'revoked', userId, version: '1', changedAt: enabled.changedAt },
      { status: 'unconfigured', userId },
      { ...enabled, userId: randomUUID() },
      { status: 'enabled' },
    ]) {
      await expect(
        createFounderAuthority({ s2s: undefined, ...options, fetcher: vi.fn<typeof fetch>().mockResolvedValue(response(data)) })(ctx),
      ).rejects.toHaveProperty('code');
    }
    await expect(
      createFounderAuthority({ s2s: undefined, ...options, fetcher: vi.fn<typeof fetch>().mockRejectedValue(new Error('network')) })(ctx),
    ).rejects.toMatchObject({ code: 'authority.unavailable' });
    await expect(createFounderAuthority({ s2s: undefined })(ctx)).rejects.toMatchObject({ code: 'authority.unavailable' });
    await expect(
      createFounderAuthority({
        s2s: undefined,
        ...options,
        fetcher: vi.fn<typeof fetch>().mockResolvedValue(new Response('{}', { status: 403 })),
      })(ctx),
    ).rejects.toMatchObject({ code: 'operator.denied' });
  });
  it('rejects API keys, subaccounts, stale tokens and missing MFA before calling identity', async () => {
    const fetcher = vi.fn<typeof fetch>();
    for (const p of [
      null,
      { ...principal, kid: 'key' },
      { ...principal, sub_account: randomUUID() },
      { ...principal, mfa: false },
      { ...principal, expiresAt: new Date(0) },
    ]) {
      await expect(createFounderAuthority({ s2s: undefined, ...options, fetcher })({ ...ctx, principal: p })).rejects.toMatchObject({
        code: 'operator.denied',
      });
    }
    expect(fetcher).not.toHaveBeenCalled();
    await expect(createFounderAuthority({ s2s: undefined, ...options, fetcher })({ ...ctx, service: 'svc-admin' })).rejects.toMatchObject({
      code: 'operator.denied',
    });
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe('live founder authority with only its S2S key', () => {
  // Catches: svc-pay's founder check to identity signing only with the shared secret, so with S2S_AUTH_MODE=keypair
  // identity refuses it and every founder action reads as authority unavailable; and a forwarded principal left out of
  // what the key signs, so another principal could ride on the same signature; and a refusal to call at all when the
  // shared secret is unset, which production allows in keypair mode.
  it('is signed by svc-pay for svc-identity, binding the forwarded principal', async () => {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    const x = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url');
    const keyring: Keyring = [{ kid: 'svc-pay.a', svc: 'svc-pay', use: 's2s', x }];
    const signer = createServiceSigner({
      service: 'svc-pay',
      kid: 'svc-pay.a',
      privateKey: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64url'),
      keyring,
    });
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response(enabled));
    expect(await createFounderAuthority({ identityUrl: options.identityUrl, s2s: { signer, mode: 'keypair' }, fetcher })(ctx)).toBe(userId);
    const [url, init] = fetcher.mock.calls[0]!;
    const headers = init?.headers as Record<string, string>;
    const judged = (h: Record<string, string>) =>
      verifyServiceRequest(
        { method: 'POST', url: new URL(String(url)).pathname, headers: h, body: String(init?.body) },
        { verifier: createServiceVerifier({ self: 'svc-identity', keyring, bootSecond: 0 }), mode: 'keypair' },
      );
    expect(judged(headers)).toEqual({ service: 'svc-pay', scheme: 'keypair', rejected: null });
    expect(judged({ ...headers, 'x-intafaced-principal': JSON.stringify({ userId: randomUUID() }) })).toMatchObject({ service: null });
  });
});
