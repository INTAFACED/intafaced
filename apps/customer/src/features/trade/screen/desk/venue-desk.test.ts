import { describe, expect, it } from 'vitest';
import { amountForValue, slippageLimit, valueOf } from './venue-desk';

describe('the slippage limit, from the venue’s own best prices', () => {
  const best = { symbol: 'BTC-USDC', bid: '59999.9', ask: '60000.1' };
  it('a buy pays at most the ask plus the bound, a sell at least the bid less it, each rounded toward the market', () => {
    expect(slippageLimit('buy', best, '100', '0.1')).toBe('60600');
    expect(slippageLimit('sell', best, '100', '0.1')).toBe('59400');
    expect(slippageLimit('buy', best, '50', '0.1')).toBe('60300');
    expect(slippageLimit('buy', { ...best, ask: '1.23456' }, '100', '0.0001')).toBe('1.2469');
  });
  it('the limit is a price the venue takes: at most 5 significant figures, rounded toward the market', () => {
    const btc = { symbol: 'BTC-PERP', bid: '62423', ask: '62432' };
    expect(slippageLimit('buy', btc, '50', '0.1')).toBe('62744');
    expect(slippageLimit('sell', btc, '50', '0.1')).toBe('62111');
  });
});

describe('J-cex-spot-03: market by spend, every time in force, self-trade, tag and unit', () => {
  it('a spend sizes the most whole lots whose cost at the worst price stays within it', () => {
    expect(amountForValue('100', '60300.2', '0.00001')).toBe('0.00165');
    expect(amountForValue('100', '60300.2', '0.0001')).toBe('0.0016');
    expect(amountForValue('1', '60300.2', '0.0001')).toBeNull();
    expect(amountForValue('', '60300.2', '0.0001')).toBeNull();
    expect(amountForValue('100', null, '0.0001')).toBeNull();
    expect(valueOf('0.001', '30000')).toBe('30');
  });
});
