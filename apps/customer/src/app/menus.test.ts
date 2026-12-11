import { describe, expect, it } from 'vitest';
import { tabSpecs } from './menus';

describe('the Trade dropdown', () => {
  // A trader finds the markets and their own past orders, positions and closed trades from the Trade menu alone: each is a
  // row of its own, outside the Advanced group, in Simple as in Pro.
  it('lists Markets, the workspace, Buy and sell, Convert, Orders, Positions and Journal outside the Advanced group, in both modes', () => {
    for (const mode of ['simple', 'pro'] as const) {
      const trade = tabSpecs(mode, true).find((tab) => tab.door === 'Trade');
      const main = trade?.items.filter((item) => !item.group).map((item) => item.href);
      expect(main, mode).toEqual([
        '/trade',
        '/trade/futures',
        '/trade/buy',
        '/trade/convert',
        '/trade/orders',
        '/trade/positions',
        '/trade/journal',
      ]);
    }
  });

  it("opens the markets list from the Trade door, the phone bottom bar's Trade tab included, never a desk, in both modes", () => {
    for (const mode of ['simple', 'pro'] as const) {
      const trade = tabSpecs(mode, true).find((tab) => tab.door === 'Trade');
      expect(trade?.href, mode).toBe('/trade');
      expect(
        trade?.items.map((item) => item.href).filter((href) => href.startsWith('/trade/spot/')),
        mode,
      ).toEqual([]);
    }
  });
});
