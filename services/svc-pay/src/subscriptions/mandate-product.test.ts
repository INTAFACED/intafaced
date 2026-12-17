import { describe, expect, it } from 'vitest';
import { MAX_ATTEMPTS_PER_CYCLE } from './charge-cycle.js';
import { DUNNING_STALL_REASON, dunningAttemptsExhausted, mandateDunningBound } from './mandate-product.js';

describe('mandate lifecycle law (SPEC §4 Done bar pieces)', () => {
  it('dunning is bounded then stalls — not an infinite retry invent', () => {
    expect(mandateDunningBound()).toEqual({
      maxAttemptsPerCycle: MAX_ATTEMPTS_PER_CYCLE,
      afterLimit: 'stall_named',
      stallReason: DUNNING_STALL_REASON,
    });
    expect(dunningAttemptsExhausted(MAX_ATTEMPTS_PER_CYCLE - 1)).toBe(false);
    expect(dunningAttemptsExhausted(MAX_ATTEMPTS_PER_CYCLE)).toBe(true);
    expect(MAX_ATTEMPTS_PER_CYCLE).toBeGreaterThan(0);
    expect(MAX_ATTEMPTS_PER_CYCLE).toBeLessThanOrEqual(5);
  });
});
