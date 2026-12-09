import { describe, expect, it } from 'vitest';
import { kycCasesRead, tabPlan } from './record';

const USER = '0b6f7a3e-1c2d-4e5f-8a9b-0c1d2e3f4a5b';

describe('what each tab reads', () => {
  it('a verification case row carries the two-founder approve (kyc.approve), on the documents tab and the case page', () => {
    expect(tabPlan('documents', USER).reads.find((r) => r.id === 'identity.kyc-cases')?.rowAction).toBe('identity.kyc.approve');
    expect(kycCasesRead(USER, USER).rowAction).toBe('identity.kyc.approve');
  });
});
