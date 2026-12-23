import { fmtAmount, fmtPct, marketName, num, type Decimal, type MarketRow as MarketData, type TickerRow } from '../../../../data';
import { add, compareDecimal, dec, ratio, signOf, str, sub } from '../../../../data/decimal';
import { marketVenue } from '../../../../data/market-name';
import { coinHref, normalizePair } from '../../../../app/navigation';

export type TickerMap = Record<string, TickerRow> | undefined;

export type FavoriteControl = { on: boolean; onToggle: () => void } | { signInHref: string };

export type Mode = 'simple' | 'pro';
export type Tab = 'favorites' | 'all' | 'spot' | 'perps';
export type Chip = 'all' | 'gainers' | 'losers' | 'new';
export type SortKey = 'name' | 'price' | 'change' | 'volume';
type SortDir = 'asc' | 'desc';
export interface Sort {
  key: SortKey;
  dir: SortDir;
}

function byDecimal(a: Decimal | null | undefined, b: Decimal | null | undefined, dir: SortDir): number {
  const aKnown = dec(a) !== null;
  const bKnown = dec(b) !== null;
  if (!aKnown || !bKnown) return aKnown === bKnown ? 0 : aKnown ? -1 : 1;
  const order = compareDecimal(a, b) ?? 0;
  return dir === 'asc' ? order : -order;
}

export interface FilterState {
  tab: Tab;
  chip: Chip;
  quote: string | null;
  query: string;
  sort: Sort | null;
  favorites: readonly string[];
}

export interface Entry {
  market: MarketData;
  ticker: TickerRow | undefined;
  perp?: PerpFacts;
  readsLikeAnother?: boolean;
}

export interface PerpFacts {
  maxLeverage: Decimal | null;
  funding1h: Decimal | null;
  openInterest: Decimal | null;
}

export const isPerp = (entry: Entry): boolean => entry.perp !== undefined;

export function leverageText(perp: PerpFacts | undefined): string | null {
  const value = perp?.maxLeverage ?? null;
  if (dec(value) === null) return null;
  return `${fmtAmount(value, { places: 0 })}x`;
}

export function fundingPlaces(rate: Decimal | null | undefined): number {
  const fraction = typeof rate === 'string' ? (rate.split('.')[1] ?? '').replace(/0+$/, '') : '';
  return Math.max(4, fraction.length - 2);
}

/** A list's rounded rate: four decimals, or as many as the first digit needs, so a small rate never reads as zero. */
export function shortFundingPlaces(rate: Decimal | null | undefined): number {
  return Math.max(4, (typeof rate === 'string' ? (rate.split('.')[1] ?? '') : '').search(/[1-9]/) - 1);
}

export function fundingText(perp: PerpFacts | undefined): string {
  const rate = perp?.funding1h ?? null;
  return fmtPct(rate, { places: fundingPlaces(rate) });
}

export function interestText(market: MarketData, perp: PerpFacts | undefined): string {
  const value = perp?.openInterest ?? null;
  if (dec(value) === null) return '—';
  return num.volume(value, market.quote);
}

export const baseName = (entry: Entry) => (entry.readsLikeAnother ? entry.market.base : marketName(entry.market.base));
export const displayName = (entry: Entry) => `${baseName(entry)}${entry.perp ? '-PERP' : `/${entry.market.quote}`}`;

/** Bitcoin is the first market a person meets, wherever nobody chose another order. */
export function bitcoinFirst(entries: readonly Entry[]): Entry[] {
  const lead = (entry: Entry) => Number(entry.market.base === 'BTC' && entry.market.orderable);
  return [...entries].sort((a, b) => lead(b) - lead(a));
}

export function byVolume(entries: readonly Entry[]): Entry[] {
  const sorted = [...entries].sort((a, b) => byDecimal(a.ticker?.quoteVolume24h, b.ticker?.quoteVolume24h, 'desc'));
  const key = (entry: Entry) => `${entry.market.base}|${isPerp(entry)}`;
  return sorted.filter((entry, i) => sorted.findIndex((other) => key(other) === key(entry)) === i);
}

const absolute = (value: Decimal | null | undefined): Decimal | null => (value == null ? null : value.replace(/^[-−]/, ''));

export function topMovers(entries: readonly Entry[], size = 6): Entry[] {
  const moved = entries.filter((entry) => dec(entry.ticker?.last) !== null && dec(entry.ticker?.changePct24h) !== null);
  return byVolume(moved)
    .sort((a, b) => byDecimal(absolute(a.ticker?.changePct24h), absolute(b.ticker?.changePct24h), 'desc'))
    .slice(0, size);
}

export function entriesFor(markets: readonly MarketData[], tickers: TickerMap, options: { includePaused?: boolean } = {}): Entry[] {
  return markets
    .filter((market) => market.orderable || options.includePaused)
    .map((market) => ({ market, ticker: tickers?.[market.symbol] }));
}

export const isPaused = (entry: Entry) => !entry.market.orderable;

export const isAnnounced = (market: MarketData) =>
  market.listing === 'upcoming' || market.listing === 'delisting' || market.assetClass === 'equity';

export function quotesOf(markets: readonly MarketData[]): string[] {
  const rank = (quote: string) => ['USDT', 'USDC'].indexOf(quote);
  return [...new Set(markets.map((market) => market.quote))].sort((a, b) => {
    const ra = rank(a) < 0 ? 9 : rank(a);
    const rb = rank(b) < 0 ? 9 : rank(b);
    return ra - rb || a.localeCompare(b);
  });
}

const normalise = (text: string) => text.toLowerCase().replace(/[\s/_-]+/g, '');

function matchesQuery(market: MarketData, query: string, name: string | null): boolean {
  const needle = normalise(query.trim());
  if (!needle) return true;
  return [market.symbol, `${market.base}${market.quote}`, name ?? ''].some((text) => normalise(text).includes(needle));
}

const hasListed = (entry: Entry) => entry.market.listedAt !== null && !Number.isNaN(Date.parse(entry.market.listedAt));
const listedMs = (entry: Entry) => (hasListed(entry) ? Date.parse(entry.market.listedAt as string) : 0);

export function anyListed(entries: readonly Entry[]): boolean {
  return entries.some(hasListed);
}

export function visibleEntries(
  entries: readonly Entry[],
  state: FilterState,
  nameOf: (base: string) => string | null = () => null,
): Entry[] {
  let rows = [...entries];
  if (state.tab === 'favorites') {
    const order = new Map(state.favorites.map((symbol, index) => [symbol, index]));
    rows = rows.filter((entry) => order.has(entry.market.symbol));
    rows.sort((a, b) => (order.get(a.market.symbol) ?? 0) - (order.get(b.market.symbol) ?? 0));
  }
  if (state.quote) rows = rows.filter((entry) => entry.market.quote === state.quote);
  if (state.chip === 'gainers') rows = rows.filter((entry) => signOf(entry.ticker?.changePct24h) === 1);
  if (state.chip === 'losers') rows = rows.filter((entry) => signOf(entry.ticker?.changePct24h) === -1);
  if (state.chip === 'new') rows = rows.filter(hasListed);
  if (state.query.trim()) rows = rows.filter((entry) => matchesQuery(entry.market, state.query, nameOf(entry.market.base)));

  const index = new Map(entries.map((entry, position) => [entry.market.symbol, position]));
  const original = (a: Entry, b: Entry) => (index.get(a.market.symbol) ?? 0) - (index.get(b.market.symbol) ?? 0);
  const sort = state.sort;
  if (sort) {
    const compare = (a: Entry, b: Entry): number => {
      switch (sort.key) {
        case 'name': {
          const order = a.market.base.localeCompare(b.market.base) || a.market.quote.localeCompare(b.market.quote);
          return sort.dir === 'asc' ? order : -order;
        }
        case 'price':
          return byDecimal(a.ticker?.last, b.ticker?.last, sort.dir);
        case 'change':
          return byDecimal(a.ticker?.changePct24h, b.ticker?.changePct24h, sort.dir);
        case 'volume':
          return byDecimal(a.ticker?.quoteVolume24h, b.ticker?.quoteVolume24h, sort.dir);
      }
    };
    return rows.sort((a, b) => compare(a, b) || original(a, b));
  }
  if (state.chip === 'gainers')
    return rows.sort((a, b) => byDecimal(a.ticker?.changePct24h, b.ticker?.changePct24h, 'desc') || original(a, b));
  if (state.chip === 'losers')
    return rows.sort((a, b) => byDecimal(a.ticker?.changePct24h, b.ticker?.changePct24h, 'asc') || original(a, b));
  if (state.chip === 'new') return rows.sort((a, b) => listedMs(b) - listedMs(a) || original(a, b));
  if (state.tab === 'favorites') return rows;
  return bitcoinFirst(rows.sort((a, b) => byDecimal(a.ticker?.quoteVolume24h, b.ticker?.quoteVolume24h, 'desc') || original(a, b)));
}

type CardId = 'popular' | 'new' | 'gainers';
export interface Card {
  id: CardId;
  entries: Entry[];
}

/** The simple Buy, Sell and Convert forms trade a venue coin against USDC only, with market orders. */
export const hasSimpleForm = (market: MarketData): boolean => !market.venue || (market.quote === 'USDC' && !market.limitOnly);

export function marketTarget(market: MarketData, mode: Mode, isHidden: (path: string) => boolean, signedIn = true): string | null {
  const desk = `/trade/spot/${normalizePair(market.symbol)}`;
  if (!hasSimpleForm(market)) return isHidden(desk) ? null : desk;
  const coin = `/coin/${encodeURIComponent(market.base)}${market.venue ? `?quote=${encodeURIComponent(market.quote)}` : ''}`;
  if (mode === 'simple' && signedIn && !isHidden('/coin/:asset')) return coin;
  if (mode === 'simple' && !isHidden('/trade/buy')) return `/trade/buy?asset=${encodeURIComponent(market.base)}`;
  return isHidden(desk) ? null : desk;
}

export function entryTarget(entry: Entry, mode: Mode, isHidden: (path: string) => boolean, signedIn = true): string | null {
  if (!entry.perp) return marketTarget(entry.market, mode, isHidden, signedIn);
  return isHidden('/trade/futures') ? null : `/trade/futures/${encodeURIComponent(entry.market.symbol)}`;
}

/** Where pressing the coin itself leads. Someone without an account opens its public page and never lands on the desk; Trade and Buy keep `entryTarget`. */
export function coinTarget(entry: Entry, mode: Mode, isHidden: (path: string) => boolean, signedIn = true): string | null {
  return (signedIn || mode === 'pro' ? null : coinPageOf(entry, isHidden)) ?? entryTarget(entry, mode, isHidden, signedIn);
}

/** The coin page shows open markets of our main venue: a coin's future, or its spot price in a dollar coin. */
export function coinPageOf(entry: Entry, isHidden: (path: string) => boolean): string | null {
  const { market } = entry;
  const spot = !isPerp(entry);
  if (!market.orderable || marketVenue(market.symbol) !== null || isHidden('/coin/:asset')) return null;
  if (spot && market.quote !== 'USDC' && market.quote !== 'USDT') return null;
  return coinHref(market.base) + (spot && market.venue ? `?quote=${encodeURIComponent(market.quote)}` : '');
}

export function volumeText(market: MarketData, ticker: TickerRow | undefined): string {
  const value = ticker?.quoteVolume24h ?? null;
  if (dec(value) === null) return '—';
  return num.volume(value, market.quote);
}

export function spreadRatio(ticker: TickerRow | undefined): Decimal | null {
  const bid = dec(ticker?.bid);
  const ask = dec(ticker?.ask);
  if (bid === null || ask === null || bid <= 0n || ask < bid) return null;
  const share = ratio(sub(ask, bid) * 2n, add(ask, bid));
  return share === null ? null : str(share);
}

export function spreadText(ticker: TickerRow | undefined): string {
  return fmtPct(spreadRatio(ticker), { places: 3, signed: false });
}
