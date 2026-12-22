import { describe, expect, it } from 'vitest';
import { mainMarket, type MarketView } from './search-markets';

const market = (symbol: string, perp: boolean, volume: string | null) => ({ symbol, perp, volume }) as MarketView;
const SPOT = market('BTC/USDC', false, '900');
const PERP = market('BTC-PERP', true, '2500000');

describe('the one market that stands for a coin', () => {
  // Catches: a coin on Home showing a hardly traded market with no history, while its busy one is a row further down.
  it('is the busiest one, and the futures market while the trading desk is open', () => {
    expect(mainMarket([SPOT, PERP], false)).toBe(PERP);
    expect(mainMarket([market('PURR/USDC', false, '5000'), market('PURR-PERP', true, '10')], true)?.symbol).toBe('PURR-PERP');
    expect(mainMarket([market('PURR/USDC', false, '5000'), market('PURR-PERP', true, '10')], false)?.symbol).toBe('PURR/USDC');
  });

  it('is the first one listed when no volume is known, and nothing without a market', () => {
    expect(mainMarket([market('BTC/USDC', false, null), market('BTC-PERP', true, null)], false)?.symbol).toBe('BTC/USDC');
    expect(mainMarket([], true)).toBeNull();
  });
});
