import { describe, expect, it } from 'vitest';
import { PAY_WITHDRAWAL_ADDRESSES_CALLERS, payWithdrawalAddressesInputSchema } from './index.js';
import { SERVICE_NAMES } from './service-keys.js';

const W1 = '11111111-1111-4111-8111-111111111111';

describe('pay withdrawal addresses contract (J-portfolio-03 #2)', () => {
  it('names one caller, a real service', () => {
    expect(PAY_WITHDRAWAL_ADDRESSES_CALLERS).toEqual(['svc-bank']);
    for (const caller of PAY_WITHDRAWAL_ADDRESSES_CALLERS) expect(SERVICE_NAMES).toContain(caller);
  });

  it('takes uuids only, at least one, and no extra field', () => {
    expect(payWithdrawalAddressesInputSchema.safeParse({ userId: 'u', withdrawalIds: [W1] }).success).toBe(true);
    expect(payWithdrawalAddressesInputSchema.safeParse({ userId: 'u', withdrawalIds: [] }).success).toBe(false);
    expect(payWithdrawalAddressesInputSchema.safeParse({ userId: 'u', withdrawalIds: ['nope'] }).success).toBe(false);
    expect(payWithdrawalAddressesInputSchema.safeParse({ userId: 'u', withdrawalIds: [W1], extra: 1 }).success).toBe(false);
  });
});
