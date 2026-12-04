import { describe, expect, it } from 'vitest';
import { PLACE_PANEL, placeOf, whosTradingHref } from './places';

// The addresses of the journal, the risk rules and a perpetual's market analytics open the desk with that part open,
// from the address alone, so a reload opens it again.
describe('the places the desk opens from an address', () => {
  it('the journal, with its trade, replay and equity views', () => {
    for (const path of [
      '/trade/journal',
      '/trade/journal/',
      '/trade/journal?trade=t1',
      '/trade/journal?replay=t1',
      '/trade/journal?view=equity',
    ])
      expect(placeOf(path), path).toBe('journal');
    expect(PLACE_PANEL.journal).toBe('closed-trades');
  });

  it("the daily loss limit's page", () => {
    expect(placeOf('/trade/risk/rules')).toBe('rules');
    expect(placeOf('/trade/risk/rules?symbol=ETH-PERP')).toBe('rules');
    // Risk control is a room of its own, not this page.
    expect(placeOf('/trade/risk')).toBeNull();
  });

  it("the Positions panel's All venues tab", () => {
    for (const path of ['/trade/positions', '/trade/positions/', '/trade/positions?subAccount=0xabc', '/trade/futures?open=positions'])
      expect(placeOf(path), path).toBe('positions');
    expect(placeOf('/trade/futures')).toBeNull();
  });

  it("a perpetual's Who's trading tab", () => {
    expect(whosTradingHref('BTC-PERP')).toBe('/trade/futures?symbol=BTC-PERP&open=whos-trading');
    expect(placeOf(whosTradingHref('BTC-PERP'))).toBe('whos-trading');
    expect(PLACE_PANEL['whos-trading']).toBe('asset');
  });

  it('nothing for the desk on its own, or a part opened another way', () => {
    for (const path of ['/trade/futures', '/trade/futures?symbol=ETH-PERP', '/trade/futures?open=settings', '/trade/futures?open=alerts'])
      expect(placeOf(path), path).toBeNull();
  });
});
