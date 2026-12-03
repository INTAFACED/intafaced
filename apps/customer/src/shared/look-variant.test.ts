import { describe, expect, it } from 'vitest';
import { lookVariantOf } from './look-variant';

describe('the design round switch', () => {
  it('draws the layout a test build asks for', () => {
    expect(lookVariantOf('?look=a', true)).toBe('a');
    expect(lookVariantOf('?look=b', true)).toBe('b');
    expect(lookVariantOf('?next=%2Fhome&look=c', true)).toBe('c');
  });

  it('draws layout a without the switch or with an unknown value', () => {
    expect(lookVariantOf('', true)).toBe('a');
    expect(lookVariantOf('?look=d', true)).toBe('a');
    expect(lookVariantOf('?look=B', true)).toBe('a');
  });

  it('ignores the switch on a real-money build', () => {
    expect(lookVariantOf('?look=b', false)).toBe('a');
    expect(lookVariantOf('?look=c', false)).toBe('a');
  });
});
