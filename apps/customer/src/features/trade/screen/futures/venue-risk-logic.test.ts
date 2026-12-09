import { describe, expect, it } from 'vitest';
import { marginAssetChoices } from './venue-risk-logic';

// J-derivatives-02 #3 #7: buying power and the room under the open-interest cap, only from the venue's own figures.

describe('venue risk figures', () => {
  it("offers the settle asset and every held asset, never the market's own margin balance a second time", () => {
    // Hyperliquid: the perp account's USDC is listed as USDC-PERP and margins the order when USDC is chosen.
    const hl = { quoteAsset: 'USDC', marginBalance: 'USDC-PERP' };
    expect(marginAssetChoices(hl, ['USDC', 'USDC-PERP', 'PURR'])).toEqual(['USDC', 'PURR']);
    expect(marginAssetChoices(hl, ['USDC-PERP'])).toEqual(['USDC']);
    // A venue whose margin balance is the settle asset itself, or a spot market with none, keeps every held asset.
    expect(marginAssetChoices({ quoteAsset: 'USDC', marginBalance: 'USDC' }, ['BTC', 'USDC'])).toEqual(['USDC', 'BTC']);
    expect(marginAssetChoices({ quoteAsset: 'USDC', marginBalance: null }, ['USDC-PERP'])).toEqual(['USDC', 'USDC-PERP']);
  });
});
