import { describe, expect, it } from 'vitest';
import { ACCEPTED_INTERNAL_PREFERENCE_BPS, capInternalPreferenceBps } from './router.js';
import { resolvesInternalPreferenceBps } from './sor-policy.js';

describe('describeSorRoutingPolicy — execution.sor honesty door', () => {
  it('cannot raise the house thumb above the accepted ceiling', () => {
    expect(resolvesInternalPreferenceBps()).toBe(ACCEPTED_INTERNAL_PREFERENCE_BPS);
    expect(resolvesInternalPreferenceBps(undefined)).toBe(ACCEPTED_INTERNAL_PREFERENCE_BPS);
    expect(resolvesInternalPreferenceBps(10_000)).toBe(capInternalPreferenceBps(10_000));
    expect(resolvesInternalPreferenceBps(0)).toBe(0);
  });
});
