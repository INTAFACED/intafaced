import { SCALE } from '@intafaced/money-math';
import { fmtAmount, fmtPct, fmtPrice, fmtUsd, type Decimal, type MarketRow as MarketData, type TickerRow } from '../../../../data';
import { add, compareDecimal, dec, ratio, signOf, str, sub } from '../../../../data/decimal';
import { normalizePair } from '../../../../app/navigation';

export type TickerMap = Record<string, TickerRow> | undefined;

export type MarketColumn = 'name' | 'price' | 'change' | 'spark' | 'range' | 'volume' | 'action';
export const ALL_COLUMNS: readonly MarketColumn[] = ['name', 'price', 'change', 'spark', 'range', 'volume', 'action'];

export type Mode = 'simple' | 'pro';
export type Tab = 'favorites' | 'all' | 'spot' | 'perps';
export type Chip = 'all' | 'gainers' | 'losers' | 'new';
export type SortKey = 'name' | 'price' | 'change' | 'volume';
type SortDir = 'asc' | 'desc';
export interface Sort {
  key: SortKey;
  dir: SortDir;
}

const isUsdQuote = (quote: string) => quote === 'USDT' || quote === 'USDC' || quote === 'USD';

function byDecimal(a: Decimal | null | undefined, b: Decimal | null | undefined, dir: SortDir): number {
  const aKnown = dec(a) !== null;
  const bKnown = dec(b) !== null;
  if (!aKnown || !bKnown) return aKnown === bKnown ? 0 : aKnown ? -1 : 1;
  const order = compareDecimal(a, b) ?? 0;
  return dir === 'asc' ? order : -order;
}

export function nextSort(current: Sort | null, key: SortKey): Sort | null {
  const first: SortDir = key === 'name' ? 'asc' : 'desc';
  const second: SortDir = first === 'asc' ? 'desc' : 'asc';
  if (!current || current.key !== key) return { key, dir: first };
  return current.dir === first ? { key, dir: second } : null;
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

export function fundingText(perp: PerpFacts | undefined): string {
  const rate = perp?.funding1h ?? null;
  return fmtPct(rate, { places: fundingPlaces(rate) });
}

export function interestText(market: MarketData, perp: PerpFacts | undefined): string {
  const value = perp?.openInterest ?? null;
  if (dec(value) === null) return '—';
  return isUsdQuote(market.quote) ? fmtUsd(value, { compact: true }) : `${fmtAmount(value, { places: 2 })} ${market.quote}`;
}

export const displayName = (entry: Entry) => (entry.perp ? `${entry.market.base}-PERP` : `${entry.market.base}/${entry.market.quote}`);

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

export function matchesQuery(market: MarketData, query: string, name: string | null): boolean {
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
  return rows.sort((a, b) => byDecimal(a.ticker?.quoteVolume24h, b.ticker?.quoteVolume24h, 'desc') || original(a, b));
}

type CardId = 'popular' | 'new' | 'gainers';
export interface Card {
  id: CardId;
  entries: Entry[];
}

export function topCards(entries: readonly Entry[], size = 3): Card[] {
  if (entries.length <= size) return [];
  const base: FilterState = { tab: 'spot', chip: 'all', quote: null, query: '', sort: null, favorites: [] };
  const pick = (rows: Entry[]) =>
    rows.filter((entry, i) => rows.findIndex((other) => other.market.base === entry.market.base) === i).slice(0, size);
  const cards: Card[] = [{ id: 'popular', entries: pick(visibleEntries(entries, base)) }];
  const fresh = pick(visibleEntries(entries, { ...base, chip: 'new' }));
  if (fresh.length > 0) cards.push({ id: 'new', entries: fresh });
  const up = pick(visibleEntries(entries, { ...base, chip: 'gainers' }));
  if (up.length > 0) cards.push({ id: 'gainers', entries: up });
  return cards;
}

export function marketTarget(market: MarketData, mode: Mode, isHidden: (path: string) => boolean, signedIn = true): string | null {
  const desk = `/trade/spot/${normalizePair(market.symbol)}`;
  if (market.venue) return isHidden(desk) ? null : desk;
  if (mode === 'simple' && signedIn && !isHidden('/coin/:asset')) return `/coin/${encodeURIComponent(market.base)}`;
  if (mode === 'simple' && !isHidden('/trade/buy')) return `/trade/buy?asset=${encodeURIComponent(market.base)}`;
  return isHidden(desk) ? null : desk;
}

export function entryTarget(entry: Entry, mode: Mode, isHidden: (path: string) => boolean, signedIn = true): string | null {
  if (!entry.perp) return marketTarget(entry.market, mode, isHidden, signedIn);
  return isHidden('/trade/futures') ? null : `/trade/futures/${encodeURIComponent(entry.market.symbol)}`;
}

function displayTick(tickSize: Decimal | null | undefined, value: Decimal | null | undefined): Decimal | null | undefined {
  const tickPlaces = tickSize?.includes('.') ? tickSize.split('.')[1]!.replace(/0+$/, '').length : 0;
  const text = value?.replace(/^-/, '') ?? '';
  if (!/^\d+(\.\d+)?$/.test(text)) return tickSize;
  const [whole = '0', fraction = ''] = text.split('.');
  const wholeDigits = whole.replace(/^0+/, '').length;
  const sig = wholeDigits > 0 ? Math.max(2, 6 - wholeDigits) : (fraction.match(/^0*/)?.[0].length ?? 0) + 4;
  const places = tickSize ? Math.min(tickPlaces, sig) : sig;
  return places === 0 ? '1' : `0.${'0'.repeat(places - 1)}1`;
}

export function priceText(market: MarketData, value: Decimal | null | undefined): string {
  const price = fmtPrice(value, displayTick(market.tickSize, value));
  if (price === '—') return price;
  return isUsdQuote(market.quote) ? `$${price}` : `${price} ${market.quote}`;
}

export function volumeText(market: MarketData, ticker: TickerRow | undefined): string {
  const value = ticker?.quoteVolume24h ?? null;
  if (dec(value) === null) return '—';
  return isUsdQuote(market.quote) ? fmtUsd(value, { compact: true }) : `${fmtAmount(value, { places: 2 })} ${market.quote}`;
}

export function rangePosition(ticker: TickerRow | undefined): number | null {
  const low = dec(ticker?.low24h);
  const high = dec(ticker?.high24h);
  const last = dec(ticker?.last);
  if (low === null || high === null || last === null || high <= low) return null;
  const clamped = last < low ? low : last > high ? high : last;
  const share = ratio(clamped - low, high - low);
  if (share === null) return null;
  return Number((share * 10000n) / SCALE) / 100;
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
