import { describe, expect, it } from 'vitest';
import { lookVariant } from './look-variant';

const memory = () => {
  const data = new Map<string, string>();
  return { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => void data.set(key, value) };
};

describe('lookVariant', () => {
  it('a real-money build ignores ?look= and draws layout a', () => {
    const store = memory();
    for (const search of ['?look=b', '?look=c', '?look=a', '']) expect(lookVariant(search, false, store)).toBe('a');
    expect(store.getItem('intafaced.customer.look-variant.v1')).toBeNull();
  });

  it('a test or beta build draws the layout ?look= names', () => {
    expect(lookVariant('?look=a', true, memory())).toBe('a');
    expect(lookVariant('?look=b', true, memory())).toBe('b');
    expect(lookVariant('?x=1&look=c', true, memory())).toBe('c');
  });

  it('no ?look=, or one it does not know, draws layout a', () => {
    for (const search of ['', '?look=off', '?look=d', '?look=B']) expect(lookVariant(search, true, memory())).toBe('a');
  });

  it('keeps the chosen layout for the tab, so the next page of the screen draws it too, until ?look=a', () => {
    const store = memory();
    expect(lookVariant('?look=c', true, store)).toBe('c');
    expect(lookVariant('', true, store)).toBe('c');
    expect(lookVariant('?look=a', true, store)).toBe('a');
    expect(lookVariant('', true, store)).toBe('a');
  });

  it('a tab with no storage still draws what ?look= names', () => {
    expect(lookVariant('?look=b', true, undefined)).toBe('b');
    const refusing = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    expect(lookVariant('?look=b', true, refusing)).toBe('b');
    expect(lookVariant('', true, refusing)).toBe('a');
  });
});
