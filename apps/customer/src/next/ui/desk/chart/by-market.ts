import type { MarketId } from '../../../plug.ts';

/** Reads an immutable list once and keeps it by market, so that 3–4 charts never scan 10,000 fills or 1,000 orders each. */
export function indexByMarket<T extends { market: MarketId }>(): (all: readonly T[] | undefined, market: MarketId) => readonly T[] {
  const index = new WeakMap<readonly T[], Map<MarketId, T[]>>();
  return (all, market) => {
    if (!all || all.length === 0) return [];
    let byMarket = index.get(all);
    if (!byMarket) {
      byMarket = new Map();
      for (const one of all) {
        const list = byMarket.get(one.market);
        if (list) list.push(one);
        else byMarket.set(one.market, [one]);
      }
      index.set(all, byMarket);
    }
    return byMarket.get(market) ?? [];
  };
}
/** What is known, also when it is old. */
export const val = <T>(k: { is: string; value?: T }): T | undefined => (k.is === 'known' || k.is === 'old' ? k.value : undefined);
