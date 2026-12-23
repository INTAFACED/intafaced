import { describe, expect, it } from 'vitest';
import { coinName, isFuturesBalance } from './coin-name.js';

// Catches: a page or a message that calls a person's futures dollars by the exchange's own name for the account (#16868, #16796, #16702).
describe('the name a person reads for a coin', () => {
  it('says USDC for the futures balance, and leaves every coin and market as it is', () => {
    expect(['USDC-PERP', 'USDC', 'HYPE', 'BTC-PERP', ''].map(coinName)).toEqual(['USDC', 'USDC', 'HYPE', 'BTC-PERP', '']);
  });

  it('still tells the futures balance from the spot one', () => {
    expect(['USDC-PERP', 'USDC', 'BTC-PERP'].map(isFuturesBalance)).toEqual([true, false, false]);
  });
});
