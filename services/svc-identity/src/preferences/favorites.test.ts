import { describe, expect, it } from 'vitest';
import { parseFavorites } from './favorites.js';

// trade.favorites (intafaced#12318): the markets a person starred, kept on the account so every device shows them.

describe('trade.favorites value', () => {
  it('keeps our own markets and every shape the venue lists, in the order starred', () => {
    const value = ['BTC/USDT', 'BTC-PERP', 'xyz:NVDA-PERP', 'PURR-USDC', 'PURR-USDC@5'];
    expect(parseFavorites(value)).toEqual(value);
    expect(parseFavorites([])).toEqual([]);
  });
});
