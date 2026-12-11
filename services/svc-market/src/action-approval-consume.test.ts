import { afterEach, describe, expect, it, vi } from 'vitest';
import { partial } from '@intafaced/service-kit/testing';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { createMarketRouter } from './router.js';
import type { VendorService } from './vendor-service.js';


describe('market action-approval consume', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });







  it('user apply path is not wired through consume', async () => {
    const consume = vi.fn(async () => {
      throw new Error('apply must not consume an approval');
    });
    const applied = vi.fn(async (input: { userId: string; displayName: string; description: string }) => ({
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      userId: input.userId,
      displayName: input.displayName,
      description: input.description,
      status: 'applied' as const,
      createdAt: '2026-08-08T10:00:00.000Z',
      updatedAt: '2026-08-08T10:00:00.000Z',
    }));
    const vendors = partial<VendorService>({ applyAsVendor: applied });
    const secret = 'a-market-approval-test-edge-secret-long';
    const userId = '11111111-1111-4111-8111-111111111111';
    const raw = encodePrincipal({
      sub: userId,
      userId,
      sid: '22222222-2222-4222-8222-222222222222',
      scopes: ['market:read', 'market:write'],
      tier: 'basic',
      mfa: false,
      expiresAt: new Date(Date.now() + 60_000),
    } as Principal);
    const ctx = createEdgeContext({ secret, serviceName: 'svc-market' })({
      headers: {
        'x-intafaced-principal': raw,
        'x-intafaced-principal-sig': signPrincipalHeader(raw, secret, 'DE'),
        'x-intafaced-region': 'DE',
      },
      id: 'req-apply',
    });
    const vendor = await createMarketRouter(vendors, undefined, undefined, { consume })
      .createCaller(ctx)
      .applyAsVendor({ displayName: 'TEST shop', description: 'TEST' });
    expect(vendor.status).toBe('applied');
    expect(applied).toHaveBeenCalledWith({ userId, displayName: 'TEST shop', description: 'TEST' });
    expect(consume).not.toHaveBeenCalled();
  });
});
