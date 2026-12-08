// Issue 14397: the review's slippage line describes the order sent, from its worst price and the best price it meets.
import { describe, expect, it } from 'vitest';
import { widerThanCap, worstPriceSlippageBps } from './order-slippage';

describe('worstPriceSlippageBps', () => {
  it('names the 498.26 bps a typed worst price of 63,000 allows over a 60,010 ask, rounded up', () => {
    expect(worstPriceSlippageBps('buy', '63000', '60010')).toBe('498.26');
    expect(widerThanCap('498.26', '50')).toBe(true);
  });

  it('names exactly the cap when the worst price is the desk’s bound', () => {
    expect(worstPriceSlippageBps('buy', '90450', '90000')).toBe('50');
    expect(widerThanCap('50', '50')).toBe(false);
  });

  it('reads a sell from the bid, below it', () => {
    expect(worstPriceSlippageBps('sell', '89541', '89990')).toBe('49.9');
  });

  it('is null with no best price, and zero at or through it', () => {
    expect(worstPriceSlippageBps('buy', '63000', null)).toBeNull();
    expect(worstPriceSlippageBps('buy', '60010', '60010')).toBe('0');
  });
});
