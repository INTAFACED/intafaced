import { describe, expect, it } from 'vitest';
import { stepUpAgain } from './send-step-up';

describe('Send: the owner’s fresh confirmation (J-pay-01 #5)', () => {
  it('asks again only when the bank wants a fresh confirmation or the one given was spent', () => {
    expect(stepUpAgain('bank.step_up_required')).toBe(true);
    expect(stepUpAgain('bank.step_up_used')).toBe(true);
    // A mismatch would bind the same fields again, so it is final; every other answer is too.
    expect(stepUpAgain('bank.step_up_mismatch')).toBe(false);
    expect(stepUpAgain('bank.step_up_unavailable')).toBe(false);
    expect(stepUpAgain('bank.insufficient_funds')).toBe(false);
    expect(stepUpAgain(undefined)).toBe(false);
  });
});
