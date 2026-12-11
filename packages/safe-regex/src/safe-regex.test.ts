import { describe, expect, it } from 'vitest';
import { safeTest } from './index.js';

describe('FH-SEC-01 safe-regex (RE2)', () => {
  it('returns capture groups in order, without group 0', () => {
    const r = safeTest('^(he)(llo)$', 'hello');
    expect(r).toEqual({ ok: true, matched: true, groups: ['he', 'llo'] });
  });

  it('keeps an unmatched optional group as null', () => {
    const r = safeTest('^(x)(y)?$', 'x');
    expect(r).toEqual({ ok: true, matched: true, groups: ['x', null] });
  });

  it('returns no groups when the pattern does not match', () => {
    const r = safeTest('^(a)(b)$', 'z');
    expect(r).toEqual({ ok: true, matched: false, groups: [] });
  });




});
