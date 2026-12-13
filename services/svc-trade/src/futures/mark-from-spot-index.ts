import type { Market } from '../spot/types.js';

export function parseIndexSpotMarkets(raw: string | undefined): Map<string, string> {
  const out = new Map<string, string>();
  const text = (raw ?? '').trim();
  if (text === '') return out;
  for (const part of text.split(',')) {
    const pair = part.trim();
    if (pair === '') continue;
    const eq = pair.indexOf('=');
    const futures = eq > 0 ? pair.slice(0, eq).trim() : '';
    const spot = eq > 0 ? pair.slice(eq + 1).trim() : '';
    if (futures === '' || spot === '' || spot.includes('=')) {
      throw new Error(`TRADE_FUTURES_INDEX_SPOT_MARKETS: "${pair}" is not <futures symbol>=<spot symbol>`);
    }
    if (out.has(futures)) throw new Error(`TRADE_FUTURES_INDEX_SPOT_MARKETS: ${futures} is named twice`);
    out.set(futures, spot);
  }
  return out;
}

export type IndexMarket = Pick<Market, 'id' | 'symbol' | 'kind' | 'baseAsset' | 'quoteAsset' | 'status'>;

export interface IndexMarketLookup {
  byId(marketId: string): Promise<IndexMarket | null>;
  bySymbol(symbol: string): Promise<IndexMarket | null>;
}

export type MarkBookResolver = (marketId: string) => Promise<string | null>;

export function markBookResolver(pairs: ReadonlyMap<string, string>, markets: IndexMarketLookup): MarkBookResolver | null {
  if (pairs.size === 0) return null;
  return async (marketId) => {
    const futures = await markets.byId(marketId);
    const spotSymbol = futures?.kind === 'futures' ? pairs.get(futures.symbol) : undefined;
    if (!futures || spotSymbol === undefined) return marketId;
    const spot = await markets.bySymbol(spotSymbol);
    if (!spot || spot.kind !== 'spot' || spot.status !== 'active') return null;
    if (spot.baseAsset !== futures.baseAsset || spot.quoteAsset !== futures.quoteAsset) return null;
    return spot.id;
  };
}
