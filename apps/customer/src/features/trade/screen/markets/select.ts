/**
 * Pure rules for the markets list: which rows show, in what order, which cards sit above the table, and the
 * small text/number helpers a row needs. No React here, so every rule is unit tested (select.test.ts).
 * Money is decimal strings and bigint only; floats appear once, to place the range marker (drawing).
 */
import { SCALE } from '@intafaced/money-math';
import { fmtAmount, fmtPct, fmtPrice, fmtUsd, type Decimal, type MarketRow as MarketData, type TickerRow } from '../../../../data';
import { add, compareDecimal, dec, ratio, signOf, str, sub } from '../../../../data/decimal';
import { normalizePair } from '../../../../app/navigation';

export type TickerMap = Record<string, TickerRow> | undefined;

/** Columns the table can show, in the order they are drawn. */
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

/** Compare two nullable decimals; unknown values sort last in either direction. */
function byDecimal(a: Decimal | null | undefined, b: Decimal | null | undefined, dir: SortDir): number {
  const aKnown = dec(a) !== null;
  const bKnown = dec(b) !== null;
  if (!aKnown || !bKnown) return aKnown === bKnown ? 0 : aKnown ? -1 : 1;
  const order = compareDecimal(a, b) ?? 0;
  return dir === 'asc' ? order : -order;
}

/** Click a header: a number column starts high-to-low, Name starts A-Z; a third click puts the default order back. */
export function nextSort(current: Sort | null, key: SortKey): Sort | null {
  const first: SortDir = key === 'name' ? 'asc' : 'desc';
  const second: SortDir = first === 'asc' ? 'desc' : 'asc';
  if (!current || current.key !== key) return { key, dir: first };
  return current.dir === first ? { key, dir: second } : null;
}

export interface FilterState {
  tab: Tab;
  chip: Chip;
  /** Quote currency filter ("USDT"), or null for every quote. */
  quote: string | null;
  query: string;
  sort: Sort | null;
  /** Saved favourite symbols, oldest first. */
  favorites: readonly string[];
}

export interface Entry {
  market: MarketData;
  ticker: TickerRow | undefined;
  /** Set on a perpetual only: its venue facts, each null until a read carries it. */
  perp?: PerpFacts;
}

/** A perpetual's facts from the venue read; null where the read carries none, drawn as "—". */
export interface PerpFacts {
  /** A multiple, "40". */
  maxLeverage: Decimal | null;
  /** The hourly funding rate as a ratio, "0.000012". */
  funding1h: Decimal | null;
  /** The open contracts' value in the quote asset. */
  openInterest: Decimal | null;
}

export const isPerp = (entry: Entry): boolean => entry.perp !== undefined;

/** "40x", or null when the venue publishes no maximum. */
export function leverageText(perp: PerpFacts | undefined): string | null {
  const value = perp?.maxLeverage ?? null;
  if (dec(value) === null) return null;
  return `${fmtAmount(value, { places: 0 })}x`;
}

/**
 * The places a funding rate takes as a percent: at least four (funding is a small rate), and every digit the venue
 * published, so "0.0000125" reads "+0.00125%" here as it does on the futures desk, never rounded to "+0.0013%"
 * (intafaced issue 14857).
 */
export function fundingPlaces(rate: Decimal | null | undefined): number {
  const fraction = typeof rate === 'string' ? (rate.split('.')[1] ?? '').replace(/0+$/, '') : '';
  return Math.max(4, fraction.length - 2);
}

/** "+0.0012%", "+0.00125%": the venue's funding rate digit for digit; "—" when unknown or not a perpetual. */
export function fundingText(perp: PerpFacts | undefined): string {
  const rate = perp?.funding1h ?? null;
  return fmtPct(rate, { places: fundingPlaces(rate) });
}

/** Open interest in the quote currency, compact ("$2.9B"); "—" when unknown or not a perpetual. */
export function interestText(market: MarketData, perp: PerpFacts | undefined): string {
  const value = perp?.openInterest ?? null;
  if (dec(value) === null) return '—';
  return isUsdQuote(market.quote) ? fmtUsd(value, { compact: true }) : `${fmtAmount(value, { places: 2 })} ${market.quote}`;
}

/** The name a row reads by: "BTC-PERP" for a perpetual, "BTC/USDC" for spot. */
export const displayName = (entry: Entry) => (entry.perp ? `${entry.market.base}-PERP` : `${entry.market.base}/${entry.market.quote}`);

/** Largest 24h volume first, markets without a figure after; one row per coin and kind, so BTC-PERP and BTC/USDC both stay. */
export function byVolume(entries: readonly Entry[]): Entry[] {
  const sorted = [...entries].sort((a, b) => byDecimal(a.ticker?.quoteVolume24h, b.ticker?.quoteVolume24h, 'desc'));
  const key = (entry: Entry) => `${entry.market.base}|${isPerp(entry)}`;
  return sorted.filter((entry, i) => sorted.findIndex((other) => key(other) === key(entry)) === i);
}

const absolute = (value: Decimal | null | undefined): Decimal | null => (value == null ? null : value.replace(/^[-−]/, ''));

/** The biggest 24h moves either way, across every market that has a price and a 24h figure (the board's movers). */
export function topMovers(entries: readonly Entry[], size = 6): Entry[] {
  const moved = entries.filter((entry) => dec(entry.ticker?.last) !== null && dec(entry.ticker?.changePct24h) !== null);
  return byVolume(moved)
    .sort((a, b) => byDecimal(absolute(a.ticker?.changePct24h), absolute(b.ticker?.changePct24h), 'desc'))
    .slice(0, size);
}

/** Open markets only, or with `includePaused` the ones the service lists as not orderable too (they draw a Paused badge). */
export function entriesFor(markets: readonly MarketData[], tickers: TickerMap, options: { includePaused?: boolean } = {}): Entry[] {
  return markets
    .filter((market) => market.orderable || options.includePaused)
    .map((market) => ({ market, ticker: tickers?.[market.symbol] }));
}

/** The service lists this market but does not take orders on it right now. */
export const isPaused = (entry: Entry) => !entry.market.orderable;

/**
 * A listing the list shows although it does not trade (J-cex-spot-14 #1): one that is upcoming, or being delisted on a date,
 * or a tokenized equity while no equity licence is named (#10). Its row names the state and is never a tradeable row.
 */
export const isAnnounced = (market: MarketData) =>
  market.listing === 'upcoming' || market.listing === 'delisting' || market.assetClass === 'equity';

/** Quote currencies present, USDT and USDC first. */
export function quotesOf(markets: readonly MarketData[]): string[] {
  const rank = (quote: string) => ['USDT', 'USDC'].indexOf(quote);
  return [...new Set(markets.map((market) => market.quote))].sort((a, b) => {
    const ra = rank(a) < 0 ? 9 : rank(a);
    const rb = rank(b) < 0 ? 9 : rank(b);
    return ra - rb || a.localeCompare(b);
  });
}

const normalise = (text: string) => text.toLowerCase().replace(/[\s/_-]+/g, '');

/** Match "btc", "BTC/USDT", "btc-usdt" or a plain name such as "bitcoin". */
export function matchesQuery(market: MarketData, query: string, name: string | null): boolean {
  const needle = normalise(query.trim());
  if (!needle) return true;
  return [market.symbol, `${market.base}${market.quote}`, name ?? ''].some((text) => normalise(text).includes(needle));
}

const hasListed = (entry: Entry) => entry.market.listedAt !== null && !Number.isNaN(Date.parse(entry.market.listedAt));
const listedMs = (entry: Entry) => (hasListed(entry) ? Date.parse(entry.market.listedAt as string) : 0);

/** True when at least one open market carries a listing date, so a "New" filter has something to filter on. */
export function anyListed(entries: readonly Entry[]): boolean {
  return entries.some(hasListed);
}

/**
 * The rows for the current tab, chip, quote, search and sort. With no explicit sort the order is the one that
 * makes the chip useful: biggest gain first for Gainers, biggest fall for Losers, newest for New, most traded
 * first otherwise; markets without a figure keep the service's order after those that have one.
 */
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
  if (state.tab === 'favorites') return rows; // the order they were starred in
  return rows.sort((a, b) => byDecimal(a.ticker?.quoteVolume24h, b.ticker?.quoteVolume24h, 'desc') || original(a, b));
}

type CardId = 'popular' | 'new' | 'gainers';
export interface Card {
  id: CardId;
  entries: Entry[];
}

/**
 * The three cards above the table (UI-SPEC 5.6). Popular is the most traded; New listings needs listing dates
 * (left out when the service sends none); Top gainers needs a market that is up (left out otherwise). A short
 * market list would only repeat itself, so under four markets there are no cards.
 */
export function topCards(entries: readonly Entry[], size = 3): Card[] {
  if (entries.length <= size) return [];
  const base: FilterState = { tab: 'spot', chip: 'all', quote: null, query: '', sort: null, favorites: [] };
  // One row per coin: BTC/USDT and BTC/USDC in the same card would read as a repeat.
  const pick = (rows: Entry[]) =>
    rows.filter((entry, i) => rows.findIndex((other) => other.market.base === entry.market.base) === i).slice(0, size);
  const cards: Card[] = [{ id: 'popular', entries: pick(visibleEntries(entries, base)) }];
  const fresh = pick(visibleEntries(entries, { ...base, chip: 'new' }));
  if (fresh.length > 0) cards.push({ id: 'new', entries: fresh });
  const up = pick(visibleEntries(entries, { ...base, chip: 'gainers' }));
  if (up.length > 0) cards.push({ id: 'gainers', entries: up });
  return cards;
}

/**
 * Where a row (or its Buy/Trade button) goes. The venue's market (the venue door on) opens its spot desk in either mode: the
 * coin page and the Buy card read only our own book, which does not hold it. Otherwise Simple opens the coin page (or the Buy card while it is hidden); Pro always opens the desk,
 * whose route writes the pair with a dash ("BTC-USDT") although the service names it "BTC/USDT".
 * The coin page needs a session (it shows the person's holding), so a signed-out visitor goes to the public Buy card instead of a sign-in wall.
 * Null while the desk is hidden too (the beta's build leaves it out): the row then names its market with no link, because
 * the beta draws a link to a hidden room as nothing, with every word inside it (src/app/beta-links.ts).
 */
export function marketTarget(market: MarketData, mode: Mode, isHidden: (path: string) => boolean, signedIn = true): string | null {
  const desk = `/trade/spot/${normalizePair(market.symbol)}`;
  if (market.venue) return isHidden(desk) ? null : desk;
  if (mode === 'simple' && signedIn && !isHidden('/coin/:asset')) return `/coin/${encodeURIComponent(market.base)}`;
  if (mode === 'simple' && !isHidden('/trade/buy')) return `/trade/buy?asset=${encodeURIComponent(market.base)}`;
  return isHidden(desk) ? null : desk;
}

/**
 * Where a row of either kind goes: a perpetual opens the futures desk on its contract (null where the build hides that
 * desk); a spot market goes where `marketTarget` says.
 */
export function entryTarget(entry: Entry, mode: Mode, isHidden: (path: string) => boolean, signedIn = true): string | null {
  if (!entry.perp) return marketTarget(entry.market, mode, isHidden, signedIn);
  return isHidden('/trade/futures') ? null : `/trade/futures/${encodeURIComponent(entry.market.symbol)}`;
}

/** "$67,812.40" for a dollar-quoted market, "0.0123 BTC" otherwise; an unknown price is a bare "—". */
/**
 * The places a price is shown with: its tick's, but never more than about six significant digits, so a venue that
 * publishes a hair-thin tick (Hyperliquid's spot BTC at 0.00000001) still reads $65,206.98, never $65,206.98000000.
 */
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

/** 24h volume in the quote currency: "$1.2M" for dollar quotes, else the plain amount with its unit. */
export function volumeText(market: MarketData, ticker: TickerRow | undefined): string {
  const value = ticker?.quoteVolume24h ?? null;
  if (dec(value) === null) return '—';
  return isUsdQuote(market.quote) ? fmtUsd(value, { compact: true }) : `${fmtAmount(value, { places: 2 })} ${market.quote}`;
}

/** Where the last price sits between the day's low and high, 0 to 100, for drawing the marker. Null when unknown. */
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

/**
 * Spread as a ratio string: (ask - bid) / midpoint, in exact bigint decimals. Null when either side is unknown, not
 * above zero, or the book is crossed (ask below bid), so a bad quote shows "—" and never a made-up number.
 */
export function spreadRatio(ticker: TickerRow | undefined): Decimal | null {
  const bid = dec(ticker?.bid);
  const ask = dec(ticker?.ask);
  if (bid === null || ask === null || bid <= 0n || ask < bid) return null;
  const share = ratio(sub(ask, bid) * 2n, add(ask, bid));
  return share === null ? null : str(share);
}

/** "0.012%" for a known spread, else "—". Three places because spreads on liquid markets are tiny. */
export function spreadText(ticker: TickerRow | undefined): string {
  return fmtPct(spreadRatio(ticker), { places: 3, signed: false });
}
