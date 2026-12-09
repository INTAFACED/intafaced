import { describe, expect, it } from 'vitest';
import { chartFocusHref, layoutHref, layoutOf, unofferedChartInterval } from './places';

// The addresses of the journal, the risk rules and a perpetual's market analytics open the desk with that part open,
// from the address alone, so a reload opens it again.
describe('the places the desk opens from an address', () => {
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
