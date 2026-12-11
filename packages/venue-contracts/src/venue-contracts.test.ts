import { describe, expect, it } from 'vitest';
import { formatAmount, parseAmount } from '@intafaced/ledger-client/money';
import { roundToTick, venueSymbolBody } from './market.js';
import { annualisedFundingRate } from './rates.js';
import { requireCredentials, type VenueCredentials } from './adapter.js';
import { VenueCredentialScopeError } from './errors.js';


describe('unified instrument', () => {


  describe('roundToTick', () => {
    it('rounds a buy toward a cheaper or equal price and a sell toward a higher or equal price', () => {
      const tick = parseAmount('0.5');
      const price = parseAmount('30000.3');
      const buy = roundToTick(price, tick, 'buy');
      const sell = roundToTick(price, tick, 'sell');
      expect(buy <= price).toBe(true);
      expect(sell >= price).toBe(true);
      expect(formatAmount(buy)).toBe('30000');
      expect(formatAmount(sell)).toBe('30000.5');
    });

    it('handles a non-decimal tick, which a decimal-places model cannot express', () => {
      const tick = parseAmount('25');
      const price = parseAmount('4013');
      const buy = roundToTick(price, tick, 'buy');
      const sell = roundToTick(price, tick, 'sell');
      expect(buy <= price).toBe(true);
      expect(sell >= price).toBe(true);
      expect(formatAmount(buy)).toBe('4000');
      expect(formatAmount(sell)).toBe('4025');
    });

    it('leaves an on-tick price alone', () => {
      const tick = parseAmount('0.5');
      const price = parseAmount('30000.5');
      expect(roundToTick(price, tick, 'buy')).toBe(price);
      expect(roundToTick(price, tick, 'sell')).toBe(price);
    });

    it('refuses a non-positive tick instead of returning the price unchanged', () => {
      const price = parseAmount('30000.3');
      expect(() => roundToTick(price, parseAmount('0'), 'buy')).toThrow(/non-positive tick/);
      expect(() => roundToTick(price, parseAmount('-0.5'), 'sell')).toThrow(/non-positive tick/);
    });

    it('preserves caller limits and exact tick alignment at 18dp and beyond safe integer prices', () => {
      const prices = ['0.000000000000000001', '0.123456789012345678', '9007199254740993.123456789012345678'];
      const ticks = ['0.000000000000000001', '0.000000000000000007', '0.025', '25'];
      for (const rawPrice of prices) {
        for (const rawTick of ticks) {
          const price = parseAmount(rawPrice);
          const tick = parseAmount(rawTick);
          const buy = roundToTick(price, tick, 'buy');
          const sell = roundToTick(price, tick, 'sell');
          expect(buy <= price && sell >= price).toBe(true);
          expect(buy % tick).toBe(0n);
          expect(sell % tick).toBe(0n);
          expect(parseAmount(formatAmount(buy))).toBe(buy);
          expect(parseAmount(formatAmount(sell))).toBe(sell);
        }
      }
    });
  });

});


describe('funding', () => {


  it('refuses a blank or corrupt interval instead of inventing a zero funding rate', () => {
    expect(annualisedFundingRate({ rate: 0n, intervalSeconds: 28_800 })).toBe(0n);
    expect(formatAmount(annualisedFundingRate({ rate: parseAmount('0.0001'), intervalSeconds: 31_536_000 }))).toBe('0.0001');

    const rate = parseAmount('0.01');
    const corrupt: unknown[] = [undefined, null, '', 0, -1, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NaN, 31_536_001];
    const outcomes = corrupt.map((intervalSeconds) => {
      try {
        const invented = annualisedFundingRate({ rate, intervalSeconds: intervalSeconds as number });
        return { intervalSeconds, outcome: `returned ${invented.toString()}` };
      } catch (error) {
        const name = error instanceof Error ? error.name : typeof error;
        return { intervalSeconds, outcome: `threw ${name}` };
      }
    });
    expect(outcomes).toEqual(corrupt.map((intervalSeconds) => ({ intervalSeconds, outcome: 'threw FundingIntervalError' })));
  });
});

describe('credentials — the loud failure', () => {
  const tradeOnly: VenueCredentials = { venueId: 'v', apiKey: 'k', apiSecret: 's', scopes: ['read', 'trade'] };





  it('refuses a folded withdrawal scope, a plural transfer, an empty scope list, and a blank scope', () => {
    const universalUnderscore: VenueCredentials = { ...tradeOnly, scopes: ['trade', 'universal_transfer'] };
    const pluralTransfer: VenueCredentials = { ...tradeOnly, scopes: ['trade', 'transfers'] };
    const internalTransfer: VenueCredentials = { ...tradeOnly, scopes: ['internal_transfer'] };
    const emptyScopes: VenueCredentials = { ...tradeOnly, scopes: [] };
    const blankScope: VenueCredentials = { ...tradeOnly, scopes: [''] };
    const whitespaceScope: VenueCredentials = { ...tradeOnly, scopes: ['   '] };
    const trade: VenueCredentials = { ...tradeOnly, scopes: ['trade'] };

    expect(() => requireCredentials('v', 'placeOrder', universalUnderscore)).toThrow(VenueCredentialScopeError);
    expect(() => requireCredentials('v', 'placeOrder', pluralTransfer)).toThrow(VenueCredentialScopeError);
    expect(() => requireCredentials('v', 'placeOrder', internalTransfer)).toThrow(VenueCredentialScopeError);
    expect(() => requireCredentials('v', 'placeOrder', emptyScopes)).toThrow(VenueCredentialScopeError);
    expect(() => requireCredentials('v', 'placeOrder', blankScope)).toThrow(VenueCredentialScopeError);
    expect(() => requireCredentials('v', 'placeOrder', whitespaceScope)).toThrow(VenueCredentialScopeError);
    expect(requireCredentials('v', 'placeOrder', trade)).toBe(trade);
    expect(requireCredentials('v', 'placeOrder', tradeOnly)).toBe(tradeOnly);
  });
});

describe('venueSymbolBody', () => {
  it("drops a HIP-3 market's lower-case DEX prefix and nothing else", () => {
    expect(venueSymbolBody('xyz:TSLA-PERP')).toBe('TSLA-PERP');
    expect(venueSymbolBody('BTC-PERP')).toBe('BTC-PERP');
    expect(venueSymbolBody('XYZ:TSLA-PERP')).toBe('XYZ:TSLA-PERP');
    expect(venueSymbolBody('a:b:C')).toBe('b:C');
  });
});
