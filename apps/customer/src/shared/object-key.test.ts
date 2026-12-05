import { describe, expect, it } from 'vitest';
import { keyOf } from './object-key';

describe('keyOf', () => {
  it('gives one object the same key every time and another object a different one', () => {
    const a = {};
    const b = {};
    expect(keyOf(a)).toBe(keyOf(a));
    expect(keyOf(a)).not.toBe(keyOf(b));
    expect(keyOf(null)).toBe(keyOf(undefined));
    expect(keyOf(null)).not.toBe(keyOf(a));
  });
});
