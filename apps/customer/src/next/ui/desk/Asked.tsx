/** The market that an address means. A person types or pastes a coin's plain name there: "BTC", "btc", "bitcoin". */
import { useEffectEvent, useLayoutEffect } from 'react';
import type { Known, Live, Market, MarketId } from '../../plug';
import type { Asset } from '../../plug/markets';
import { mostTraded, useFeed, usePlug, val } from './core';

const NONE: Known<readonly Asset[]> = { is: 'known', value: [], at: 0 };
const NO_ASSETS: Live<readonly Asset[]> = { read: () => NONE, watch: () => () => {} };

function meant(name: string, markets: readonly Market[], assets: readonly Asset[]): MarketId | null {
  const same = (one: string | null) => one?.toLowerCase() === name.trim().toLowerCase();
  const market = markets.find((m) => m.id === name) ?? markets.find((m) => same(m.id));
  if (market) return market.id;
  const coin = assets.find((a) => same(a.id)) ?? assets.find((a) => same(a.name));
  // The same order as in the desk's search: the future first, then what trades most.
  return coin?.markets.find((id) => markets.some((m) => m.id === id && m.kind === 'perp' && m.open)) ?? coin?.main ?? null;
}

/**
 * Stands on the desk only until the name in the address has been looked up. `known` is false when no market has it: `market` is then the one
 * that opens without a name. A market that was found once is never looked up again, so what is in front doesn't change under a hand.
 */
export function Asked({ name, found }: { name: string; found(market: MarketId, known: boolean): void }) {
  const p = usePlug(),
    markets = useFeed(p.markets),
    assets = useFeed(p.daily?.assets ?? NO_ASSETS);
  const listed = val(markets) ?? [],
    market = meant(name, listed, val(assets) ?? []);
  // Only fresh lists can say that there is no such market.
  const first = market === null && markets.is === 'known' && assets.is === 'known' ? mostTraded(p) : null;
  const to = market ?? (listed.some((m) => m.id === first) ? first : null);
  const say = useEffectEvent(() => {
    if (to !== null) found(to, market !== null);
  });
  // Before the page is painted: nobody sees the desk of a market that doesn't exist.
  useLayoutEffect(() => say(), [to]);
  return null;
}
