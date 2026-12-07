import { describe, expect, it } from 'vitest';
import { createFounderAuthority } from '../founder-authority.js';
import { merchantRiskPolicy } from './merchant-disp-bill-rep-risk-policy.js';
import { createMerchantOpsRouter } from './router.js';

describe('M-disp-05 risk policy read', () => {
  const view = merchantRiskPolicy();

  it('publishes no number: every threshold is not set', () => {
    for (const r of view.rules) expect(r.threshold).toEqual({ state: 'not_set' });
    expect(JSON.stringify(view)).not.toMatch(/\d/);
  });

  it('without a database the router refuses closed instead of answering', async () => {
    const founderAuthority = createFounderAuthority({ identityUrl: 'https://identity.invalid', serviceSecret: 's'.repeat(32) });
    const caller = createMerchantOpsRouter({ founderAuthority }).createCaller({
      principal: {
        userId: 'u1',
        sub: 'u1',
        sid: 's1',
        scopes: ['pay:read'],
        mfa: true,
        tier: 'full',
        expiresAt: new Date(Date.now() + 600_000),
      },
      service: null,
      region: 'DE',
      requestId: 'r1',
      forwardedPrincipal: { raw: 'p', signature: 's', region: 'DE' },
    } as never);
    await expect(caller.merchantOps.risk.policy({})).rejects.toMatchObject({ message: 'pay.merchant_ops_unavailable' });
  });
});
