import { describe, expect, it } from 'vitest';
import type { VenueFill } from '../venue-api';
import { countedDay } from './RulesPanes';
import { str } from '../../../data/decimal';

const fill = (over: Partial<VenueFill>): VenueFill =>
  ({ symbol: 'BTC-USDC', price: '60000', venueFee: '0', builderFee: '0', feeAsset: 'USDC', realisedPnl: null, ...over }) as VenueFill;
const read = (fills: VenueFill[]) => {
  const { net, fees } = countedDay(fills, 'USDC');
  return { net: net === null ? null : str(net), fees: fees === null ? null : str(fees) };
};

describe('a day against the daily loss limit', () => {
  // Catches: a fee paid in the coin bought counted as dollars, so a day over its limit reads as almost unused; both are decimal strings, so no type tells them apart.
  it('counts a fee paid in the coin at the fill’s price, as the limit does', () => {
    expect(read([fill({ venueFee: '0.001', feeAsset: 'BTC' })])).toEqual({ net: '-60', fees: '60' });
    expect(read([fill({ venueFee: '1.5', builderFee: '0.5', realisedPnl: '-10' })])).toEqual({ net: '-12', fees: '2' });
  });

  // Catches: a fee nobody can price added to the day as if it were the limit's own coin.
  it('leaves the day unknown when a fee has no price', () => {
    expect(read([fill({ venueFee: '1', feeAsset: 'USDT' })])).toEqual({ net: null, fees: null });
  });
});
