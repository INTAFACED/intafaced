import { describe, expect, it } from 'vitest';
import { marginAssetChoices } from './venue-risk-logic';


describe('venue risk figures', () => {



  it("offers the settle asset and every held asset, never the market's own margin balance a second time", () => {
    const hl = { quoteAsset: 'USDC', marginBalance: 'USDC-PERP' };
    expect(marginAssetChoices(hl, ['USDC', 'USDC-PERP', 'PURR'])).toEqual(['USDC', 'PURR']);
    expect(marginAssetChoices(hl, ['USDC-PERP'])).toEqual(['USDC']);
    expect(marginAssetChoices({ quoteAsset: 'USDC', marginBalance: 'USDC' }, ['BTC', 'USDC'])).toEqual(['USDC', 'BTC']);
    expect(marginAssetChoices({ quoteAsset: 'USDC', marginBalance: null }, ['USDC-PERP'])).toEqual(['USDC', 'USDC-PERP']);
  });





});
