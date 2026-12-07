/** SP-order-entry-03 review fix: circuit-breaker state on the market contract. */
import { describe, expect, it } from 'vitest';
import { pairHaltSchema } from './schemas.js';

describe('pairHaltSchema', () => {
  it('refuses a missing refusesAllOrders and an unknown refusal code', () => {
    expect(pairHaltSchema.safeParse({ circuitBreaker: '500', refusalCode: null, riskVersion: '4' }).success).toBe(false);
    expect(pairHaltSchema.safeParse({ circuitBreaker: '500', refusesAllOrders: true, refusalCode: 'x', riskVersion: '4' }).success).toBe(
      false,
    );
  });
});
