import { randomUUID } from 'node:crypto';
import { describe, it, expect } from 'vitest';
import type { Context, AccountControlInput } from '@intafaced/contracts';
import { createMerchantStateRouter } from './merchant-state-router.js';
import type { MerchantStateService } from './merchant-state-service.js';
const userId = randomUUID(),
  merchantId = randomUUID();
const ctx: Context = {
  principal: {
    userId,
    sub: userId,
    sid: randomUUID(),
    scopes: ['admin:read', 'admin:write'],
    mfa: true,
    tier: 'full',
    expiresAt: new Date(Date.now() + 60000),
  },
  service: null,
  region: 'ID',
  requestId: randomUUID(),
};
const input: AccountControlInput = {
  requestId: randomUUID(),
  target: { area: 'merchant', merchantId },
  action: 'restrict',
  reason: 'Review merchant activity',
  expectedVersion: '0',
};
const state = {} as MerchantStateService;
describe('legacy merchant writer shares founder controls', () => {
  it('missing live control integration fails closed', async () => {
    const caller = createMerchantStateRouter(state).createCaller(ctx);
    await expect(caller.merchantState.set(input)).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
  });
});
