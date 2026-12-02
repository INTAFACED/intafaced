import { describe, expect, it } from 'vitest';
import { favoritesPreferenceSchema, FAVORITES_MAX } from '@intafaced/contracts/favorites-preferences';
import { PREFERENCE_NAMESPACES } from './preferences.js';
import { FAVORITES_NAMESPACE, parseFavorites } from './favorites.js';

// trade.favorites (intafaced#12318): the markets a person starred, kept on the account so every device shows them.

describe('trade.favorites value', () => {
  it('keeps our own markets and every shape the venue lists, in the order starred', () => {
    const value = ['BTC/USDT', 'BTC-PERP', 'xyz:NVDA-PERP', 'PURR-USDC', 'PURR-USDC@5'];
    expect(parseFavorites(value)).toEqual(value);
    expect(parseFavorites([])).toEqual([]);
  });
  it('refuses a repeat, a symbol of no market shape, a non-list and too many', () => {
    for (const bad of [['BTC-PERP', 'BTC-PERP'], ['not a symbol'], [''], [3], { 'BTC-PERP': true }, 'BTC-PERP', null])
      expect(() => parseFavorites(bad), JSON.stringify(bad)).toThrow('identity.preferences_value_invalid');
    const many = Array.from({ length: FAVORITES_MAX + 1 }, (_, n) => `C${n}-PERP`);
    expect(() => parseFavorites(many)).toThrow('identity.preferences_value_invalid');
  });
  it('is a namespace the door stores, and the reply shape the customer app reads', () => {
    expect(PREFERENCE_NAMESPACES).toContain(FAVORITES_NAMESPACE);
    expect(favoritesPreferenceSchema.parse({ namespace: 'trade.favorites', version: 2, value: ['BTC-PERP'] }).value).toEqual(['BTC-PERP']);
  });
});
