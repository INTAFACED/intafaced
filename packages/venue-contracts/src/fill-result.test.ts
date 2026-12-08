import { describe, expect, it } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client/money';
import { fillResultOf } from './fill-result.js';

// One fill's result after fees, worked by hand. Every figure is TEST.
const a = parseAmount;
const fill = (
  over: Partial<{ symbol: string; price: string; venueFee: string; builderFee: string; feeAsset: string; realisedPnl: string | null }> = {},
) => {
  const f = {
    symbol: 'BTC-PERP',
    price: '60000',
    venueFee: '0',
    builderFee: '0',
    feeAsset: 'USDC',
    realisedPnl: null as string | null,
    ...over,
  };
  return {
    symbol: f.symbol,
    price: a(f.price),
    venueFee: a(f.venueFee),
    builderFee: a(f.builderFee),
    feeAsset: f.feeAsset,
    realisedPnl: f.realisedPnl === null ? null : a(f.realisedPnl),
  };
};

describe('fillResultOf', () => {
  it('takes the venue fee and the builder fee off the realised result; an opening fill has only its fees', () => {
    expect(fillResultOf(fill({ realisedPnl: '-5', venueFee: '0.3', builderFee: '0.2' }), 'USDC')).toBe(a('-5.5'));
    expect(fillResultOf(fill({ venueFee: '0.02' }), 'USDC')).toBe(a('-0.02'));
    expect(fillResultOf(fill({ venueFee: '-0.25' }), 'USDC')).toBe(a('0.25'));
  });

  it("values a fee in the fill's own base asset at that fill's price, rounded up", () => {
    expect(fillResultOf(fill({ symbol: 'HYPE-USDC', price: '30', venueFee: '0.01', feeAsset: 'HYPE' }), 'USDC')).toBe(a('-0.3'));
    expect(fillResultOf(fill({ symbol: 'BTC-USDC', venueFee: '0.000001', feeAsset: 'BTC' }), 'USDC')).toBe(a('-0.06'));
  });

  it('counts no fill whose fee is in a third asset: that asset has no price here, and the fill price is not its price', () => {
    expect(fillResultOf(fill({ realisedPnl: '7', venueFee: '0.01', feeAsset: 'USDH' }), 'USDC')).toBeNull();
    // A spot sell on a market quoted in another asset pays its fee in that quote: not the base, not the collateral.
    expect(fillResultOf(fill({ symbol: 'BTC-USDT', venueFee: '0.5', feeAsset: 'USDT' }), 'USDC')).toBeNull();
  });
});
