import type { MarketRow, TickerRow } from '../../../data';
import { compareDecimal } from '../../../data/decimal';

const order = (a: string | null, b: string | null): number => compareDecimal(a, b) ?? 0;

export interface Listing {
  base: string;
  symbol: string;
  market: MarketRow;
  perp?: boolean;
}

const quoteRank: Record<string, number> = { USDT: 0, USDC: 1 };
const fallbackOrder = ['BTC', 'ETH', 'IFC'];

export const isUsdQuote = (quote: string) => quote === 'USDT' || quote === 'USDC' || quote === 'USD';

export function listings(markets: MarketRow[]): Listing[] {
  const byBase = new Map<string, Listing>();
  for (const market of markets) {
    if (!market.orderable) continue;
    const current = byBase.get(market.base);
    const rank = quoteRank[market.quote] ?? 9;
    if (!current || rank < (quoteRank[current.market.quote] ?? 9))
      byBase.set(market.base, { base: market.base, symbol: market.symbol, market });
  }
  return [...byBase.values()];
}

export function withPerpetuals(spot: Listing[], perpetuals: MarketRow[]): Listing[] {
  return [...spot, ...listings(perpetuals).map((item) => ({ ...item, perp: true }))];
}

function fallbackIndex(list: Listing[], item: Listing): number {
  const named = fallbackOrder.indexOf(item.base);
  return named >= 0 ? named : fallbackOrder.length + list.indexOf(item);
}

function topCards(list: Listing[], tickers: Record<string, TickerRow> | undefined, count: number): Listing[] {
  const activity = (item: Listing) => tickers?.[item.symbol]?.quoteVolume24h ?? null;
  const active = (item: Listing) => order(activity(item), '0') > 0;
  return [...list]
    .sort((a, b) => {
      if (active(a) !== active(b)) return active(a) ? -1 : 1;
      if (active(a) && active(b)) {
        const byActivity = order(activity(b), activity(a));
        if (byActivity !== 0) return byActivity;
      }
      return fallbackIndex(list, a) - fallbackIndex(list, b);
    })
    .slice(0, count);
}

export type Moving = Record<'gainers' | 'losers' | 'volume', Listing[]>;

export function whatsMoving(list: Listing[], tickers: Record<string, TickerRow> | undefined, count: number): Moving {
  const change = (item: Listing) => tickers?.[item.symbol]?.changePct24h ?? null;
  const going = (way: 1 | -1) =>
    list
      .filter((item) => change(item) !== null && order(change(item), '0') === way)
      .sort((a, b) => way * order(change(b), change(a)))
      .slice(0, count);
  return { gainers: going(1), losers: going(-1), volume: topCards(list, tickers, count) };
}
