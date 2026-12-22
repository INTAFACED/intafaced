import { describe, expect, it } from 'vitest';
import { defineCopy } from './i18n';

describe('a count shown with a noun', () => {
  const copy = defineCopy('test.count-words', {
    orders: { one: '{count} open order in {symbol}', other: '{count} open orders in {symbol}' },
  });

  it('picks the form the count needs', () => {
    const { t } = copy.forLocale('en');
    expect(t('orders', { count: 0, symbol: 'BTC' })).toBe('0 open orders in BTC');
    expect(t('orders', { count: 1, symbol: 'BTC' })).toBe('1 open order in BTC');
    expect(t('orders', { count: '2', symbol: 'BTC' })).toBe('2 open orders in BTC');
  });

  it('refuses a translation that drops a plural message or its placeholders', () => {
    const en = { n: { one: '{count} order', other: '{count} orders' } } as const;
    expect(() => defineCopy('test.count-words-flat', en, { fr: { n: '{count} ordres' as never } })).toThrow(/placeholder mismatch/);
    expect(() => defineCopy('test.count-words-lost', en, { fr: { n: { one: 'un ordre', other: 'des ordres' } } })).toThrow(
      /placeholder mismatch/,
    );
    expect(() => defineCopy('test.count-words-empty', { n: { one: '', other: '{count} orders' } })).toThrow(/Empty authored UI message/);
  });
});

describe('the words a screen draws with', () => {
  // Catches: words handed out as a new function on every redraw, so every menu, key and price line is built again each time a price moves; the words on screen stay right.
  it('come from the same function on every redraw, so a list built from them is not built again', () => {
    const copy = defineCopy('test.steady-words', { size: 'Size' }, { fr: { size: 'Taille' } });
    expect(copy.forLocale('en').t).toBe(copy.forLocale('en').t);
    expect(copy.forLocale('fr').t('size')).toBe('Taille');
    expect(copy.forLocale('en').t('size')).toBe('Size');
  });
});
