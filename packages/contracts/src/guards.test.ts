import { describe, expect, it } from 'vitest';
import { isRecord } from './index.js';

describe('isRecord', () => {
  it('accepts a plain object, an empty object and an object made without a prototype', () => {
    expect(isRecord({ a: 1 })).toBe(true);
    expect(isRecord({})).toBe(true);
    expect(isRecord(Object.create(null))).toBe(true);
  });

  it('refuses null, undefined, arrays and primitives', () => {
    for (const v of [null, undefined, [], [1], 0, 1, '', 'x', true, false, 1n, Symbol('s')]) expect(isRecord(v)).toBe(false);
  });
});
