import { describe, expect, it } from 'vitest';
import { annualisedOf, fundingDirection } from './venue-funding-logic';

// intafaced issue 14857: the funding a short on ETH-PERP earns, read before the order is placed.
describe('funding on the ticket and in the Funding tab', () => {
  // Catches: the rate a year counted by 365x24 periods or 8760 rounding drift instead of the whole periods svc-trade counts, so the tab and the door disagree; types see only strings.
  it("annualises the venue's hourly rate by the whole hours in a year, as svc-trade counts each history row", () => {
    expect(annualisedOf('0.0000125', 3600)).toBe('0.1095');
    expect(annualisedOf('-0.0001', 8 * 3600)).toBe('-0.1095');
    expect(annualisedOf('0.0000125', null)).toBeNull();
  });

  // Catches: the payer flipped for a side or a sign, which tells a short earning funding that it pays; nothing else tests the direction.
  it('names who pays: a positive rate has the longs pay the shorts, a negative one the reverse', () => {
    expect(fundingDirection('0.0000125', 'sell')).toBe('receives');
    expect(fundingDirection('0.0000125', 'buy')).toBe('pays');
    expect(fundingDirection('-0.0000125', 'sell')).toBe('pays');
    expect(fundingDirection('-0.0000125', 'buy')).toBe('receives');
    expect(fundingDirection('0', 'buy')).toBe('none');
  });
});
