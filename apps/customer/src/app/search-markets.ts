import { dec } from '../data/decimal';
import { marketCoin, marketName, marketVenue, onCoinPage } from '../data/market-name';
import type { Decimal, Loadable, MarketRow, TickerRow } from '../data/types';
import { onDesk } from '../data/venue-market-states';
import type { AnswerMarket } from './search-answers';
import type { CoinWords } from './search-ask';

export interface MarketView {
  symbol: string;
  name: string;
  coin: string;
  coinName: string;
  quote: string;
  perp: boolean;
  last: Decimal | null;
  mark: Decimal | null;
  off?: Decimal | null | undefined;
  change: Decimal | null;
  /** The close a US stock's change counts from. Null where it is over 24 hours. */
  close: NonNullable<TickerRow['sinceClose']> | null;
  volume: Decimal | null;
  funding: Decimal | null;
  interest: Decimal | null;
  /** When `last` was true: its trade, or else the read that brought it. */
  pricedAt: number | 'reading' | null;
  desk: string;
  /** Null where no coin page shows this market. */
  coinPage: string | null;
}
interface Listed {
  view: MarketView;
  lot: string;
  step: NonNullable<AnswerMarket['step']>;
  haystack: string;
}
export interface MarketIndex {
  listed: readonly Listed[];
  byVolume: readonly MarketView[];
  coins: CoinWords;
  tradable: readonly AnswerMarket[];
}

export interface IndexedFrom {
  source: readonly MarketRow[];
  perps: ReadonlySet<string>;
  tickers: Readonly<Record<string, TickerRow>> | undefined;
  /** When the prices were read. */
  pricesAt: number | 'reading' | null;
  facts: Readonly<Record<string, { funding: Decimal | null; interest: Decimal | null }>>;
  favorites: readonly string[];
  futuresHidden: boolean;
  dollar: string | null;
  nameOf: (coin: string) => string | null;
  deskOf: (symbol: string, perp: boolean) => string;
  pageOf: (base: string) => string;
}

/** The age of the prices on screen. Marks whose stream and read both stopped lie over a newer read, so theirs counts. */
export const readAt = (tickers: Loadable<unknown>, marksOldSince: number | null): IndexedFrom['pricesAt'] =>
  tickers.status === 'ready' ? Math.min(tickers.asOf, marksOldSince ?? Infinity) : tickers.status === 'loading' ? 'reading' : null;
const pricedAt = (readAt: IndexedFrom['pricesAt'], tradedAt: string | null | undefined) =>
  typeof readAt === 'number' && tradedAt ? Math.min(readAt, Date.parse(tradedAt)) : readAt;

export function indexMarkets(from: IndexedFrom): MarketIndex {
  const { source, perps, tickers, facts, nameOf } = from;
  const favorites = new Set(from.favorites);
  const listed = source.flatMap<Listed & { favorite: boolean; volume: bigint }>((market) => {
    const perp = perps.has(market.symbol);
    if (!market.orderable || (perp && from.futuresHidden)) return [];
    const coin = marketCoin(market.base);
    const title = nameOf(coin);
    const read = tickers?.[market.symbol];
    const ticker = read && onDesk(read);
    const desk = from.deskOf(market.symbol, perp);
    return [
      {
        lot: market.lotSize,
        step: { tickSize: market.tickSize, priceSignificantFigures: market.priceSignificantFigures ?? null },
        haystack: `${market.symbol} ${marketName(market.symbol)} ${market.base} ${market.quote} ${title ?? ''}`.toLowerCase(),
        favorite: favorites.has(market.symbol) || favorites.has(coin),
        volume: dec(ticker?.quoteVolume24h) ?? -1n,
        view: {
          symbol: market.symbol,
          name: marketName(market.symbol),
          coin: market.base,
          coinName: title ?? coin,
          quote: market.quote,
          perp,
          last: ticker?.last ?? null,
          mark: ticker?.mark ?? null,
          off: ticker?.offReference,
          change: ticker?.changePct24h ?? null,
          close: ticker?.sinceClose ?? null,
          volume: ticker?.quoteVolume24h ?? null,
          funding: facts[market.symbol]?.funding ?? null,
          interest: facts[market.symbol]?.interest ?? null,
          pricedAt: pricedAt(from.pricesAt, ticker?.lastAt),
          desk,
          coinPage: onCoinPage(market.symbol, market.quote, perp) ? from.pageOf(market.base) : null,
        },
      },
    ];
  });
  const byVolume = [...listed].sort((a, b) =>
    a.favorite !== b.favorite ? (a.favorite ? -1 : 1) : b.volume > a.volume ? 1 : b.volume < a.volume ? -1 : 0,
  );
  const mainFirst = [...listed]
    .filter(({ view }) => view.perp || from.dollar === null || view.quote === from.dollar)
    .sort((a, b) => Number(marketVenue(a.view.symbol) !== null) - Number(marketVenue(b.view.symbol) !== null));
  const coins = new Map<string, string>();
  for (const { view } of mainFirst) {
    const coin = marketCoin(view.coin);
    for (const word of [coin, view.coinName, view.name, view.symbol]) {
      const key = word.toLowerCase();
      if (!coins.has(key)) coins.set(key, coin);
    }
  }
  return {
    listed,
    byVolume: byVolume.map(({ view }) => view),
    coins,
    tradable: mainFirst.map(({ view, lot, step }) => ({
      symbol: view.symbol,
      name: view.name,
      coin: marketCoin(view.coin),
      coinName: view.coinName,
      perp: view.perp,
      last: view.last,
      mark: view.mark,
      lot,
      step,
      desk: view.desk,
    })),
  };
}

const volumeOf = (market: MarketView) => dec(market.volume) ?? -1n;
export function mainMarket(markets: readonly MarketView[], futuresFirst: boolean): MarketView | null {
  const futures = futuresFirst ? markets.find((market) => market.perp) : undefined;
  return futures ?? markets.reduce<MarketView | null>((best, one) => (best && volumeOf(best) >= volumeOf(one) ? best : one), null);
}

const DOLLAR_QUOTES: ReadonlySet<string> = new Set(['USD', 'USDC']);
/** A coin's markets that are priced in dollars, the one its card shows first. */
export function pricesOfCoin(index: MarketIndex, coin: string, futuresFirst: boolean): MarketView[] {
  const mine = index.listed.flatMap(({ view }) => (marketCoin(view.coin) === coin && DOLLAR_QUOTES.has(view.quote) ? [view] : []));
  const main = mainMarket(mine, futuresFirst);
  return main ? [main, ...mine.filter((one) => one !== main)] : [];
}

export function findMarkets(
  index: MarketIndex,
  text: string,
  { ranked, futuresFirst }: { ranked: boolean; futuresFirst: boolean },
): MarketView[] {
  const typed = text.trim().toLowerCase();
  const words = typed.split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const rank = ({ view }: Listed) => {
    if (!ranked) return 0;
    const coin = marketCoin(view.coin).toLowerCase();
    if (coin === typed || view.coinName.toLowerCase() === typed || view.name.toLowerCase() === typed)
      return futuresFirst && view.perp ? 0 : 1;
    return coin.startsWith(typed) || view.coinName.toLowerCase().startsWith(typed) ? 2 : 3;
  };
  return index.listed
    .filter((market) => words.every((word) => market.haystack.includes(word)))
    .map((market) => ({ market, rank: rank(market) }))
    .sort((a, b) => a.rank - b.rank)
    .map(({ market }) => market.view);
}
