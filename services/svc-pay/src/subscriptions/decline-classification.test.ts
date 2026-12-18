import { describe, expect, it } from 'vitest';
import { HARD_DECLINE_CODES, SOFT_FAILURE_CODES, classifyFailureCode, isHardDecline } from './charge-cycle.js';

describe('subscription failure code classification (soft vs hard)', () => {
  it('keeps SOFT_FAILURE_CODES and HARD_DECLINE_CODES strictly disjoint', () => {
    const soft = new Set<string>(SOFT_FAILURE_CODES);
    const overlap = HARD_DECLINE_CODES.filter((code) => soft.has(code));
    expect(overlap).toEqual([]);
  });

  it('classifies every hard decline code as hard, case- and whitespace-insensitively', () => {
    for (const code of HARD_DECLINE_CODES) {
      expect(classifyFailureCode(code), code).toBe('hard');
      expect(isHardDecline(code), code).toBe(true);
      expect(classifyFailureCode(`  ${code.toUpperCase()}  `), code).toBe('hard');
    }
  });

  it('classifies every soft failure code as soft, case- and whitespace-insensitively', () => {
    for (const code of SOFT_FAILURE_CODES) {
      expect(classifyFailureCode(code), code).toBe('soft');
      expect(isHardDecline(code), code).toBe(false);
      expect(classifyFailureCode(`  ${code.toUpperCase()}  `), code).toBe('soft');
    }
  });

  it('fails closed on unlisted card.* decline codes so new issuer hard declines are never retried', () => {
    for (const code of ['card.test_unlisted_reason', 'card.issuer_59', 'card.new_permanent_code']) {
      expect(classifyFailureCode(code), code).toBe('hard');
      expect(isHardDecline(code), code).toBe(true);
    }
  });

  it('treats missing or blank failure codes as soft (no recorded decline)', () => {
    for (const code of [null, undefined, '', '   ']) {
      expect(classifyFailureCode(code)).toBe('soft');
      expect(isHardDecline(code)).toBe(false);
    }
  });
});
