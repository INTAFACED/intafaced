/**
 * The perp desk's markets column, without React: the rows a watchlist shows from the venue's listing, their sort, the
 * search panel's groups (Recent and Popular, filtered by All, Perps or Spot), and the markets this browser picked last.
 * Every figure stays a decimal string: sorting compares scaled bigints (the kit's `sortRows`), never floats.
 */
import { mul } from '@intafaced/money-math';
import { sortRows, type SortState } from '@intafaced/ui/lit/templates';
import type { MarketRow } from '@intafaced/ui/lit';
import type { TickerRow } from '../../../data';
import type { VenueCandle } from '@intafaced/contracts/trade-venue-door';
import type { VenueMarket } from '../../../features/trade/venue-api';
import { displayAmount, formatAmount, parseAmount } from '../../../shared/money';
import { percentOf } from '../futures/venue-risk-logic';

/** The list every person has: the perpetuals the venue lists here, in its order. Never stored, never edited. */
export const PERPS_LIST = 'venue-perpetuals';
/** The spot desk's own list: the spot pairs the venue lists here, in its order. Never stored, never edited. */
export const SPOT_LIST = 'venue-spot';
/** The venue's own lists, one per desk kind: a list id that is neither is a person's watchlist. */
export const isVenueList = (id: string) => id === PERPS_LIST || id === SPOT_LIST;
/** The desk a market of this kind opens on. */
export const deskPathOf = (kind: 'perpetual' | 'spot', symbol: string) =>
  `/trade/${kind === 'spot' ? 'spot' : 'futures'}/${encodeURIComponent(symbol)}`;

/** The Markets panel's tabs: every market of the desk's kind, the person's own lists, and the day's risers and fallers among them. */
export type MarketsTab = 'all' | 'favourites' | 'gainers' | 'losers';
export const MARKETS_TABS: readonly MarketsTab[] = ['all', 'favourites', 'gainers', 'losers'];
/** The lists the Gainers and Losers tabs show, kept with the layout as a person's own list is; never stored as a watchlist. */
export const GAINERS_LIST = 'venue-gainers';
export const LOSERS_LIST = 'venue-losers';
/** Favourites when the person has no list of their own yet: an empty list, never the venue's perpetuals. */
export const FAVOURITES_LIST = 'own-favourites';

/** The tab a kept list belongs to: the built-in lists name theirs; any other id is one of the person's own lists. */
export function tabOf(list: string): MarketsTab {
  return isVenueList(list) ? 'all' : list === GAINERS_LIST ? 'gainers' : list === LOSERS_LIST ? 'losers' : 'favourites';
}

/** The list a tab opens: All opens the desk's own list (`all`, the perpetuals unless given); Favourites opens the person's first list, or the empty Favourites while they have none. */
export function listOfTab(tab: MarketsTab, ownFirst: string | null, all: string = PERPS_LIST): string {
  if (tab === 'all') return all;
  if (tab === 'gainers') return GAINERS_LIST;
  if (tab === 'losers') return LOSERS_LIST;
  return ownFirst ?? FAVOURITES_LIST;
}

/** A decimal as a scaled bigint, or null when it is missing or not a decimal. */
const scaledOrNull = (value: string | null): bigint | null => {
  if (value === null) return null;
  try {
    return parseAmount(value);
  } catch {
    return null;
  }
};

/**
 * The day's movers: Gainers holds the rows whose 24 h change is above zero, Losers those below it; a row whose change the
 * venue doesn't publish, or that hasn't moved, is in neither. Biggest move first, by the exact decimal, unless the person
 * sorts by a header.
 */
export function moversOf(rows: readonly DeskRow[], tab: 'gainers' | 'losers', sort: SortState | null): DeskRow[] {
  const moved = rows.filter((r) => {
    const change = scaledOrNull(r.dayChangePct);
    if (change === null) return false;
    return tab === 'gainers' ? change > 0n : change < 0n;
  });
  return sortDeskRows(moved, sort ?? { columnId: 'dayChangePct', direction: tab === 'gainers' ? 'desc' : 'asc' });
}

/** One watchlist row: the kit's market row, with the venue's own figures behind it (plain decimals, for the sort). */
export interface DeskRow extends MarketRow {
  /** The venue's market, or null for a saved symbol the venue doesn't list now. */
  market: VenueMarket | null;
  /** A perpetual this desk trades: a pick opens it here. A spot pair opens its own desk; an unlisted one, nothing. */
  kind: 'perpetual' | 'spot' | 'unlisted';
  mark: string | null;
  /** The price's move over the last 24 hours, signed, in money and as a ratio; null where the venue publishes none. */
  dayChange: string | null;
  dayChangePct: string | null;
  /** The value traded over the last 24 hours; null where the venue publishes none. */
  dayVolume: string | null;
  /** The funding rate per interval as a percent (`0.0013`), signed; null where the venue publishes none. */
  fundingPct: string | null;
  /** Open interest by value (its size at the mark), so one market compares with another; null where either is unknown. */
  openInterest: string | null;
}

export type Tickers = Readonly<Record<string, TickerRow>>;

export function rowOf(symbol: string, listing: readonly VenueMarket[], tickers: Tickers = {}): DeskRow {
  const market = listing.find((m) => m.symbol === symbol) ?? null;
  const mark = market?.mark.known ? market.mark.value : null;
  const fundingPct = market?.funding.known ? percentOf(market.funding.value.rate) : null;
  const openInterest = market ? openInterestValue(market) : null;
  const ticker = market ? tickers[symbol] : undefined;
  return {
    id: symbol,
    symbol: market?.baseAsset ?? symbol,
    name: symbol,
    price: mark === null ? null : displayAmount(mark),
    change: null,
    market,
    kind: market ? market.kind : 'unlisted',
    mark,
    dayChange: ticker?.change24h ?? null,
    dayChangePct: ticker?.changePct24h ?? null,
    dayVolume: ticker?.quoteVolume24h ?? null,
    fundingPct,
    openInterest: openInterest === null ? null : formatAmount(openInterest),
  };
}

const HOUR_SECONDS = 3600n;
/** A perpetual's funding rate an hour, as a ratio, whatever interval the venue settles on; null where it publishes none. */
export function hourlyFunding(market: VenueMarket): string | null {
  if (!market.funding.known) return null;
  const { rate, intervalSeconds } = market.funding.value;
  return formatAmount((parseAmount(rate) * HOUR_SECONDS) / BigInt(intervalSeconds));
}

/** The rows of one list, in its saved order (the built-in list: the venue's perpetuals in the venue's order). */
export function rowsOf(symbols: readonly string[], listing: readonly VenueMarket[], tickers: Tickers = {}): DeskRow[] {
  return symbols.map((symbol) => rowOf(symbol, listing, tickers));
}

/** The sortable columns: the market by its symbol, the figures by their exact values. */
const SORTABLE = [
  { id: 'market', sortType: 'text' as const, sortValue: (r: DeskRow) => r.id },
  { id: 'dayChange', sortType: 'decimal' as const, sortValue: (r: DeskRow) => r.dayChange },
  { id: 'dayChangePct', sortType: 'decimal' as const, sortValue: (r: DeskRow) => r.dayChangePct },
  { id: 'price', sortType: 'decimal' as const, sortValue: (r: DeskRow) => r.mark },
  { id: 'dayVolume', sortType: 'decimal' as const, sortValue: (r: DeskRow) => r.dayVolume },
  { id: 'funding', sortType: 'decimal' as const, sortValue: (r: DeskRow) => r.fundingPct },
  { id: 'openInterest', sortType: 'decimal' as const, sortValue: (r: DeskRow) => r.openInterest },
];

/** The rows in the sort asked for; with none, the list's own order. An unknown figure stays last both ways. */
export function sortDeskRows(rows: readonly DeskRow[], sort: SortState | null): DeskRow[] {
  return sortRows(rows, SORTABLE, sort);
}

/**
 * The sort after a press on a column's header, given the one in force and the one the kit asks for next: the first press
 * sorts, the second turns it round, and the third (the kit asking for the first way again) gives the list's own order back.
 */
export function pressedSort(current: SortState | null, asked: SortState): SortState | null {
  const first = asked.columnId === 'market' ? 'asc' : 'desc';
  return current?.columnId === asked.columnId && asked.direction === first ? null : asked;
}

const DAY_MS = 86_400_000;
const AVERAGE_DAYS = 30;

/** What a market's daily candles say: the average day's traded value, and the lowest and highest price of 52 weeks. */
export interface DailyFigures {
  averageVolume: string | null;
  low: string | null;
  high: string | null;
}

/**
 * The average covers the last 30 whole days (fewer for a newer market), each day's volume valued at its close; today, still
 * running, is left out, and a day with no trade (the venue sends no candle for it) counts as none traded. The range covers
 * every candle given, today's too.
 */
export function dailyFigures(candles: readonly VenueCandle[], asOf: string): DailyFigures {
  const first = candles[0];
  if (!first) return { averageVolume: null, low: null, high: null };
  const today = Math.floor(Date.parse(asOf) / DAY_MS) * DAY_MS;
  const since = Math.max(today - AVERAGE_DAYS * DAY_MS, Date.parse(first.openAt));
  const days = Math.floor((today - since) / DAY_MS);
  let traded = 0n;
  let low = parseAmount(first.lowPrice);
  let high = parseAmount(first.highPrice);
  for (const c of candles) {
    const at = Date.parse(c.openAt);
    if (at >= since && at < today) traded += mul(parseAmount(c.baseVolume), parseAmount(c.closePrice));
    const [l, h] = [parseAmount(c.lowPrice), parseAmount(c.highPrice)];
    if (l < low) low = l;
    if (h > high) high = h;
  }
  return { averageVolume: days > 0 ? formatAmount(traded / BigInt(days)) : null, low: formatAmount(low), high: formatAmount(high) };
}

export type SearchFilter = 'all' | 'perpetual' | 'spot';

/** One result of the search: a market the venue lists. */
export interface SearchHit {
  symbol: string;
  base: string;
  kind: 'perpetual' | 'spot';
}

export interface SearchGroups {
  recent: SearchHit[];
  popular: SearchHit[];
  /** In the venue's order: with a query, every listed market it matches; with none, every market when none is Popular. */
  matches: SearchHit[];
}

const hitOf = (m: VenueMarket): SearchHit => ({ symbol: m.symbol, base: m.baseAsset, kind: m.kind });
const POPULAR = 8;

/**
 * What the search panel shows. With no query: the markets picked here lately (Recent), then the venue's markets with the
 * most open interest by value (Popular, the venue's own size times its own mark; a market missing either is left out,
 * never ranked as zero), or, where none has any (spot pairs), every market in the venue's order. With a query: every listed market whose symbol or base contains it, any case. The filter keeps
 * perpetuals or spot pairs only.
 */
export function searchGroups(
  listing: readonly VenueMarket[],
  query: string,
  filter: SearchFilter,
  recent: readonly string[],
): SearchGroups {
  const kept = listing.filter((m) => filter === 'all' || m.kind === filter);
  const needle = query.trim().toLowerCase();
  if (needle !== '')
    return {
      recent: [],
      popular: [],
      matches: kept.filter((m) => m.symbol.toLowerCase().includes(needle) || m.baseAsset.toLowerCase().includes(needle)).map(hitOf),
    };
  const bySymbol = new Map(kept.map((m) => [m.symbol, m]));
  const recentHits = recent.flatMap((symbol) => {
    const m = bySymbol.get(symbol);
    return m ? [hitOf(m)] : [];
  });
  const valued = kept.flatMap((m) => {
    const value = openInterestValue(m);
    return value === null ? [] : [{ m, value }];
  });
  valued.sort((a, b) => (a.value === b.value ? 0 : a.value > b.value ? -1 : 1));
  return {
    recent: recentHits,
    popular: valued.slice(0, POPULAR).map((v) => hitOf(v.m)),
    matches: valued.length === 0 ? kept.map(hitOf) : [],
  };
}

/** Open interest by value: the venue's own size at its own mark; null where either is unknown. */
function openInterestValue(m: VenueMarket): bigint | null {
  if (!m.openInterest?.known || !m.mark.known) return null;
  return mul(parseAmount(m.openInterest.value.size), parseAmount(m.mark.value));
}

const RECENT_KEY = 'intafaced.customer.perps.recent.v1';
const RECENT_MAX = 5;

/** The markets picked on this desk lately, newest first. A display choice kept in this browser; blocked storage: none. */
export function readRecent(storage: Pick<Storage, 'getItem'> | null = safeStorage()): string[] {
  try {
    const raw = storage?.getItem(RECENT_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((s): s is string => typeof s === 'string').slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}

/** Puts `symbol` first among the recent picks and keeps the newest five; returns the new list. */
export function rememberRecent(symbol: string, storage: Pick<Storage, 'getItem' | 'setItem'> | null = safeStorage()): string[] {
  const next = [symbol, ...readRecent(storage).filter((s) => s !== symbol)].slice(0, RECENT_MAX);
  try {
    storage?.setItem(RECENT_KEY, JSON.stringify(next));
    return next;
  } catch {
    return next;
  }
}

function safeStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}
