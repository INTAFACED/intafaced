import { dec } from '../data/decimal';
import { marketCoin, marketName, marketVenue } from '../data/market-name';
import {
  keyOf,
  matchOf,
  namesOfMarkets,
  onSeveralLists,
  plainName,
  type Match,
  type MarketNames,
  type NamedMarket,
} from '../data/market-names';
import type { Decimal, MarketRow, TickerRow } from '../data/types';
import type { AnswerMarket } from './search-answers';

export interface MarketView {
  symbol: string;
  name: string;
  coin: string;
  key: string;
  coinName: string;
  quote: string;
  perp: boolean;
  last: Decimal | null;
  change: Decimal | null;
  volume: Decimal | null;
  funding: Decimal | null;
  interest: Decimal | null;
  desk: string;
  coinPage: string;
}
interface Listed {
  view: MarketView;
  lot: string;
  title: string | null;
  haystack: string;
  named: NamedMarket & { quote: string };
  volume: bigint;
}
export interface MarketIndex extends MarketNames {
  listed: readonly Listed[];
  byVolume: readonly MarketView[];
  tradable: readonly AnswerMarket[];
}

export interface IndexedFrom {
  source: readonly MarketRow[];
  perps: ReadonlySet<string>;
  tickers: Readonly<Record<string, TickerRow>> | undefined;
  facts: Readonly<Record<string, { funding: Decimal | null; interest: Decimal | null; leverage: Decimal | null }>>;
  mainList: string;
  favorites: readonly string[];
  futuresHidden: boolean;
  desktop: boolean;
  dollar: string | null;
  nameOf: (coin: string) => string | null;
  deskOf: (symbol: string, perp: boolean) => string;
  pageOf: (base: string) => string;
}

export function indexMarkets(from: IndexedFrom): MarketIndex {
  const { source, perps, tickers, facts, nameOf } = from;
  const favorites = new Set(from.favorites);
  const shown = source.filter((market) => market.orderable && !(perps.has(market.symbol) && from.futuresHidden));
  const severalLists = onSeveralLists(shown);
  const listed = shown.map((market): Listed & { favorite: boolean } => {
    const perp = perps.has(market.symbol);
    const coin = marketCoin(market.base);
    const asset = nameOf(coin);
    const title = plainName(market) ?? asset;
    const key = keyOf(market, severalLists);
    const ticker = tickers?.[market.symbol];
    const list = severalLists.has(coin) ? ` (${marketVenue(market.symbol) ?? from.mainList})` : '';
    return {
      lot: market.lotSize,
      title,
      haystack: `${market.symbol} ${marketName(market.symbol)} ${market.base} ${market.quote} ${asset ?? ''}`.toLowerCase(),
      named: market,
      favorite: favorites.has(market.symbol) || favorites.has(coin),
      volume: dec(ticker?.quoteVolume24h) ?? -1n,
      view: {
        symbol: market.symbol,
        name: marketName(market.symbol),
        coin: market.base,
        key,
        coinName: from.desktop ? `${title ?? coin}${list}` : (asset ?? coin),
        quote: market.quote,
        perp,
        last: ticker?.last ?? null,
        change: ticker?.changePct24h ?? null,
        volume: ticker?.quoteVolume24h ?? null,
        funding: facts[market.symbol]?.funding ?? null,
        interest: facts[market.symbol]?.interest ?? null,
        desk: from.deskOf(market.symbol, perp),
        coinPage: from.pageOf(market.base),
      },
    };
  });
  const byVolume = [...listed].sort((a, b) =>
    a.favorite !== b.favorite ? (a.favorite ? -1 : 1) : b.volume > a.volume ? 1 : b.volume < a.volume ? -1 : 0,
  );
  const mainFirst = [...listed]
    .filter(({ view }) => view.perp || from.dollar === null || view.quote === from.dollar)
    .sort((a, b) => Number(marketVenue(a.view.symbol) !== null) - Number(marketVenue(b.view.symbol) !== null));
  const busiest = [...mainFirst].sort((a, b) => (b.volume > a.volume ? 1 : b.volume < a.volume ? -1 : 0));
  return {
    ...namesOfMarkets(busiest.map(({ named, title, view }) => ({ ...named, key: view.key, title }))),
    listed,
    byVolume: byVolume.map(({ view }) => view),
    tradable: mainFirst.map(({ view, lot, title }) => ({
      symbol: view.symbol,
      name: view.name,
      coin: view.key,
      coinName: view.coinName,
      perp: view.perp,
      last: view.last,
      lot,
      desk: view.desk,
      about: {
        ticker: marketCoin(view.coin),
        plain: title,
        list: marketVenue(view.symbol) ?? from.mainList,
        quote: view.quote,
        volume: view.volume,
        leverage: facts[view.symbol]?.leverage ?? null,
      },
    })),
  };
}

const volumeOf = (market: MarketView) => dec(market.volume) ?? -1n;
export function mainMarket(markets: readonly MarketView[], futuresFirst: boolean): MarketView | null {
  const futures = futuresFirst ? markets.find((market) => market.perp) : undefined;
  return futures ?? markets.reduce<MarketView | null>((best, one) => (best && volumeOf(best) >= volumeOf(one) ? best : one), null);
}

const NEAREST_FIRST: readonly Match[] = ['ticker', 'name', 'starts', 'holds'];

export function findMarkets(
  index: MarketIndex,
  text: string,
  { ranked, futuresFirst }: { ranked: boolean; futuresFirst: boolean },
): MarketView[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const holdsEveryWord = (market: Listed) =>
    words.every((word) => matchOf(market.named, word, { also: [market.title, market.view.quote] }) !== null);
  const spelledIn = (market: Listed) => words.every((word) => market.haystack.includes(word.toLowerCase()));
  return index.listed
    .flatMap((market) => {
      const match = matchOf(market.named, text, { also: [market.title] }) ?? (holdsEveryWord(market) ? 'holds' : null);
      if (!ranked) return spelledIn(market) ? [{ market, rank: 0 }] : match ? [{ market, rank: 1 }] : [];
      return match ? [{ market, rank: NEAREST_FIRST.indexOf(match) }] : [];
    })
    .sort(
      (a, b) =>
        a.rank - b.rank ||
        (ranked && futuresFirst ? Number(b.market.view.perp) - Number(a.market.view.perp) : 0) ||
        (ranked && b.market.volume !== a.market.volume ? (b.market.volume > a.market.volume ? 1 : -1) : 0),
    )
    .map(({ market }) => market.view);
}
