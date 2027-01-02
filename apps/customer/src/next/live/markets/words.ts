/** What a market is called stands in `base/market-names.ts`. What it is, and what else people say for it, stands in `said.ts`. */
import type { Market } from '../../plug';

export { NAMED, NAMES } from '../../base/market-names.ts';

type Group = Market['group'];

/** A whole group by its word. */
export const GROUPS: Readonly<Record<string, Group>> = {
  crypto: 'crypto',
  cryptos: 'crypto',
  coins: 'crypto',
  stocks: 'stock',
  shares: 'stock',
  equities: 'stock',
  companies: 'stock',
  index: 'index',
  indexes: 'index',
  indices: 'index',
  metals: 'metal',
  metal: 'metal',
  commodities: 'commodity',
  commodity: 'commodity',
  currencies: 'currency',
  currency: 'currency',
  forex: 'currency',
  fx: 'currency',
};
