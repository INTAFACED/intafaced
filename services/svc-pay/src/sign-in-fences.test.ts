import type { Principal } from '@intafaced/auth';
import { describe, expect, it } from 'vitest';
import type { OwnerPayScopeMerchant } from './merchant-pay-grant-path.js';
import { assertOwnerPayScopeStillGranted } from './owner-pay-grant-recheck.js';
import { refuseSandboxKeyCalls } from './sandbox-key-fence.js';

const principal = (over: Partial<Principal> = {}): Principal => ({
  userId: '11111111-1111-4111-8111-111111111111',
  sub: '11111111-1111-4111-8111-111111111111',
  sid: '22222222-2222-4222-8222-222222222222',
  scopes: ['pay:read'],
  mfa: false,
  tier: 'full',
  expiresAt: new Date('2099-01-01T00:00:00Z'),
  ...over,
});
const owned = (over: Partial<OwnerPayScopeMerchant>) => async () => ({
  id: '33333333-3333-4333-8333-333333333333',
  userId: principal().userId,
  kybStatus: 'approved' as const,
  status: 'active' as const,
  ...over,
});
const withdrawn = { code: 'FORBIDDEN', message: 'pay.owner_grant_withdrawn' };

describe('a stored pay scope is rechecked against the live owner grant', () => {
  it('refuses pay:read after the business was rejected and pay:write after it was suspended', async () => {
    await expect(assertOwnerPayScopeStillGranted(principal(), 'pay:read', owned({ kybStatus: 'rejected' }))).rejects.toMatchObject(
      withdrawn,
    );
    await expect(assertOwnerPayScopeStillGranted(principal(), 'pay:write', owned({ status: 'suspended' }))).rejects.toMatchObject(
      withdrawn,
    );
  });

  it('allows an approved business and a person with no business, but not a member of a suspended one', async () => {
    await expect(assertOwnerPayScopeStillGranted(principal(), 'pay:read', owned({}))).resolves.toBeUndefined();
    await expect(assertOwnerPayScopeStillGranted(principal(), 'pay:read', async () => null)).resolves.toBeUndefined();
    await expect(
      assertOwnerPayScopeStillGranted(
        principal(),
        'pay:onboard',
        async () => null,
        async () => ['suspended'],
      ),
    ).rejects.toMatchObject(withdrawn);
  });
});

describe('a sandbox API key never reaches a live record', () => {
  it('is refused before any call runs, while a live key and a session pass', () => {
    expect(() => refuseSandboxKeyCalls({ principal: principal({ kid: 'k', key_env: 'sandbox' }) })).toThrow(/pay\.sandbox_key_refused/);
    for (const ctx of [{ principal: principal({ kid: 'k', key_env: 'live' }) }, { principal: principal() }, { principal: null }]) {
      expect(refuseSandboxKeyCalls(ctx)).toBe(ctx);
    }
  });
});
