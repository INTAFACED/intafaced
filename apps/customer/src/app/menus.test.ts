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
  it('lists the trading account, where the venue account is funded, outside the Advanced group: the desk with its move-money sheet open', () => {
    for (const mode of ['simple', 'pro'] as const) {
      const trade = tabSpecs(mode, true).find((tab) => tab.door === 'Trade');
      const row = trade?.items.find((item) => item.href === '/trade/futures?open=account');
      expect(row, mode).toBeDefined();
      expect(row?.group, mode).toBeUndefined();
    }
  });
});
