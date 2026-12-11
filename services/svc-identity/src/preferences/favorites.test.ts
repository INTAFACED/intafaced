import { describe, expect, it } from 'vitest';
import { parseFavorites } from './favorites.js';

describe('trade.favorites value', () => {
  it('keeps our own markets and every shape the venue lists, in the order starred', () => {
    const value = ['BTC/USDT', 'BTC-PERP', 'xyz:NVDA-PERP', 'PURR-USDC', 'PURR-USDC@5'];
    expect(parseFavorites(value)).toEqual(value);
    expect(parseFavorites([])).toEqual([]);
  });
});
