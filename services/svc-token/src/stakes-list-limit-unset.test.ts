import { describe, expect, it } from 'vitest';
import { TokenError, assertStakesListLimit } from './token-service.js';
import { userCopy } from './user-copy.js';

describe('listStakes limit unset refuse', () => {
  it('assertStakesListLimit refuses blank / NaN / 0 — never invents 50', () => {
    expect(() => assertStakesListLimit(undefined)).toThrow(TokenError);
    expect(() => assertStakesListLimit(Number.NaN)).toThrow(TokenError);
    expect(() => assertStakesListLimit(0)).toThrow(TokenError);
    try {
      assertStakesListLimit(undefined);
      throw new Error('expected refuse');
    } catch (e) {
      expect(e).toBeInstanceOf(TokenError);
      expect((e as TokenError).code).toBe('token.stakes_list_limit_unset');
      expect((e as TokenError).message).toBe('Stake list limit is unset');
      expect((e as TokenError).message).not.toMatch(/50-row|default 50/i);
      expect(userCopy((e as TokenError).code)).toBe('The stake list size is not set.');
      expect(userCopy((e as TokenError).code)).not.toMatch(/50/);
    }
  });
});
