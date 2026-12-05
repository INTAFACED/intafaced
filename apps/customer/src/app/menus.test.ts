import { describe, expect, it } from 'vitest';
import { tabSpecs } from './menus';

describe('dropdown icons', () => {
  it('gives margin, futures, options, loans and cards an icon no other row of their dropdown uses', () => {
    for (const mode of ['simple', 'pro'] as const) {
      for (const tab of tabSpecs(mode, true)) {
        for (const id of ['margin', 'futures', 'options', 'loans', 'cards']) {
          const row = tab.items.find((item) => item.id === id);
          if (!row) continue;
          const sharing = tab.items.filter((item) => item.id !== id && item.icon === row.icon).map((item) => item.id);
          expect(sharing, `${tab.door}/${id} icon "${row.icon}"`).toEqual([]);
        }
      }
    }
  });
});

describe('the Trade dropdown', () => {
  // One workspace: the menu's first entry opens the desk, on the layout the person used last, in Simple as in Pro;
  // Buy and sell and Convert stay pages of their own. Markets, Spot, Futures and the trading account are the workspace's
  // layouts and panels, so none keeps a row of its own.
  it('opens with Trading workspace, then Buy and sell and Convert, outside the Advanced group, in both modes', () => {
    for (const mode of ['simple', 'pro'] as const) {
      const trade = tabSpecs(mode, true).find((tab) => tab.door === 'Trade');
      const main = trade?.items.filter((item) => !item.group).map((item) => [item.href, item.title]);
      expect(main, mode).toEqual([
        ['/trade/futures', 'Trading workspace'],
        ['/trade/buy', 'Buy and sell'],
        ['/trade/convert', 'Convert'],
      ]);
    }
  });

  it('keeps no row for a page that is now a layout or panel of the workspace', () => {
    for (const mode of ['simple', 'pro'] as const) {
      const hrefs = tabSpecs(mode, true)
        .find((tab) => tab.door === 'Trade')
        ?.items.map((item) => item.href);
      for (const gone of ['/trade', '/trade/spot/BTC-USDT', '/trade/futures?open=account'])
        expect(hrefs, `${mode} ${gone}`).not.toContain(gone);
      expect(
        hrefs?.filter((href) => href === '/trade/futures'),
        mode,
      ).toHaveLength(1);
    }
  });
});
