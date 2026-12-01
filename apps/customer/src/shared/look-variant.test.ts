import { describe, expect, it } from 'vitest';
import { readLookVariant } from './look-variant';

const memory = (start: Record<string, string> = {}) => {
  const items = new Map(Object.entries(start));
  return { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v), items };
};

describe('readLookVariant', () => {
  it('draws layout a on a real-money build whatever the address or session says', () => {
    expect(readLookVariant('?look=b', false, memory())).toBe('a');
    expect(readLookVariant('', false, memory({ 'intafaced.look': 'c' }))).toBe('a');
  });
  it('takes a, b or c from the address on a test build and keeps it for the session', () => {
    const store = memory();
    expect(readLookVariant('?look=c', true, store)).toBe('c');
    expect(readLookVariant('?withdraw=partner', true, store)).toBe('c');
    expect(readLookVariant('?look=B', true, store)).toBe('b');
  });
  it('draws a with no value, an unknown one, or storage that refuses', () => {
    expect(readLookVariant('', true, memory())).toBe('a');
    expect(readLookVariant('?look=z', true, memory())).toBe('a');
    const refusing = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    };
    expect(readLookVariant('?look=b', true, refusing)).toBe('b');
    expect(readLookVariant('', true, refusing)).toBe('a');
  });
});
