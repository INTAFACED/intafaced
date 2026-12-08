import { describe, expect, it } from 'vitest';
import {
  PLACE_PANEL,
  chartFocusHref,
  chartIntervalOf,
  layoutHref,
  layoutOf,
  placeOf,
  unofferedChartInterval,
  whosTradingHref,
} from './places';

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

  it('the layout holding the Scanner, where /trade/screener forwards (issue 13043)', () => {
    expect(placeOf('/trade/futures?open=scanner')).toBe('scanner');
    expect(placeOf('/trade/futures?open=scanner&layout=trade-1')).toBe('scanner');
    expect(PLACE_PANEL.scanner).toBe('scanner');
  });

  it("a market's Chart focus layout, where /charts/:symbol is to forward (issue 13043)", () => {
    expect(chartFocusHref('BTC-PERP', 'perpetual')).toBe('/trade/futures?symbol=BTC-PERP&open=chart');
    expect(chartFocusHref('BTC-USDC', 'spot')).toBe('/trade/spot/BTC-USDC?open=chart');
    expect(placeOf(chartFocusHref('BTC-PERP', 'perpetual'))).toBe('chart');
    expect(placeOf(chartFocusHref('BTC-USDC', 'spot'))).toBe('chart');
    expect(placeOf('/trade/futures?open=chart&layout=chart-focus-ab12')).toBe('chart');
  });

  it("a Chart focus address may name its chart's interval, as /charts/:symbol?interval= did (issue 13043)", () => {
    expect(chartFocusHref('XRPY-PERP', 'perpetual', '1m')).toBe('/trade/futures?symbol=XRPY-PERP&open=chart&interval=1m');
    expect(chartFocusHref('BTC-USDC', 'spot', '4h')).toBe('/trade/spot/BTC-USDC?open=chart&interval=4h');
    expect(placeOf(chartFocusHref('XRPY-PERP', 'perpetual', '1m'))).toBe('chart');
    expect(chartIntervalOf(chartFocusHref('XRPY-PERP', 'perpetual', '1m'))).toBe('1m');
    expect(chartIntervalOf('/trade/futures?open=chart&interval=1h&layout=chart-focus-ab12')).toBe('1h');
    // None named, one the chart has not, or not a Chart focus address: no interval.
    expect(chartIntervalOf(chartFocusHref('XRPY-PERP', 'perpetual'))).toBeNull();
    expect(chartIntervalOf('/trade/futures?open=chart&interval=7m')).toBeNull();
    expect(chartIntervalOf('/trade/futures?interval=1m')).toBeNull();
  });

  it('names an interval the Chart focus address asks for that the feed does not offer (J-charts-desk-01 #8)', () => {
    const served = ['1m', '5m', '15m', '1h', '4h', '1d'];
    // Not a chart interval at all, or one the chart has but this feed does not serve: named as the address spells it.
    expect(unofferedChartInterval('/trade/futures?symbol=BTC-PERP&open=chart&interval=3d', served)).toBe('3d');
    expect(unofferedChartInterval('/trade/spot/BTC-USDC?open=chart&interval=3m', served)).toBe('3m');
    expect(unofferedChartInterval(`/trade/futures?open=chart&interval=${'x'.repeat(40)}`, served)).toBe('x'.repeat(16));
    // One the feed serves, none named, or not a Chart focus address: nothing to refuse.
    expect(unofferedChartInterval(chartFocusHref('BTC-PERP', 'perpetual', '1h'), served)).toBeUndefined();
    expect(unofferedChartInterval(chartFocusHref('BTC-PERP', 'perpetual'), served)).toBeUndefined();
    expect(unofferedChartInterval('/trade/futures?open=chart&interval=', served)).toBeUndefined();
    expect(unofferedChartInterval('/trade/futures?symbol=BTC-PERP&interval=3d', served)).toBeUndefined();
  });

  it('nothing for the desk on its own, or a part opened another way', () => {
    for (const path of ['/trade/futures', '/trade/futures?symbol=ETH-PERP', '/trade/futures?open=settings', '/trade/futures?open=alerts'])
      expect(placeOf(path), path).toBeNull();
  });
});

// Issue 13286: each layout has its own address, which keeps the market and the place it is on.
describe("a layout's address", () => {
  it('names the layout, and nothing when the address has none', () => {
    expect(layoutOf('/trade/futures?symbol=BTC-PERP&layout=chart-focus-1')).toBe('chart-focus-1');
    expect(layoutOf('/trade/futures?symbol=BTC-PERP')).toBeNull();
    expect(layoutOf('/trade/futures?layout=')).toBeNull();
  });

  it('changes only the layout, keeping the market, the place and the hash', () => {
    expect(layoutHref('/trade/futures?symbol=ETH-PERP', 'pnl-2')).toBe('/trade/futures?symbol=ETH-PERP&layout=pnl-2');
    expect(layoutHref('/trade/journal?trade=t1&layout=trade#x', 'pnl')).toBe('/trade/journal?trade=t1&layout=pnl#x');
    expect(layoutOf(layoutHref('/trade/spot/ETH-USDC', 'a b&c'))).toBe('a b&c');
  });
});
