/** The market that an address means. A person types or pastes a coin's plain name there: "BTC", "btc", "bitcoin". */
import type { Known, Live, Market, MarketId } from '../../plug';
import type { Asset } from '../../plug/markets';
import { mostTraded, useFeed, usePlug, val } from './core';

const NONE: Known<readonly never[]> = { is: 'known', value: [], at: 0 };
const NOTHING: Live<readonly never[]> = { read: () => NONE, watch: () => () => {} };

function meant(name: string, markets: readonly Market[], assets: readonly Asset[]): MarketId | null {
  const same = (one: string | null) => one?.toLowerCase() === name.trim().toLowerCase();
  const future = (m: Market) => m.kind === 'perp' && m.open;
  // The exchange's own future is what the coin's asset would answer too, and it is known before any price is: the chart then asks first.
  const market =
    markets.find((m) => m.id === name) ??
    markets.find((m) => same(m.id)) ??
    markets.find((m) => future(m) && !m.id.includes(':') && same(m.base));
  if (market) return market.id;
  const coin = assets.find((a) => same(a.id)) ?? assets.find((a) => same(a.name));
  // The same order as in the desk's search: the future first, then what trades most.
  return coin?.markets.find((id) => markets.some((m) => m.id === id && future(m))) ?? coin?.main ?? null;
}

/**
 * Looks up the name in the address, and says nothing until the list of markets has come. `known` is false when no market has the name: `market` is
 * then the one that opens without a name. With null it reads nothing: what is in front doesn't change under a hand.
 */
export function useMeant(name: string | null): { market: MarketId; known: boolean } | null {
  const p = usePlug(),
    markets = useFeed<readonly Market[]>(name === null ? NOTHING : p.markets),
    assets = useFeed<readonly Asset[]>(name === null ? NOTHING : (p.daily?.assets ?? NOTHING));
  const listed = val(markets);
  if (name === null || !listed) return null;
  const market = meant(name, listed, val(assets) ?? []);
  if (market !== null) return { market, known: true };
  // Only fresh lists can say that there is no such market.
  const first = markets.is === 'known' && assets.is === 'known' ? mostTraded(p) : null;
  return first !== null && listed.some((m) => m.id === first) ? { market: first, known: false } : null;
}
