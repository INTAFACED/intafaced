/**
 * The perp desk's markets column, without React: the rows a watchlist shows from the venue's listing, their sort, the
 * search panel's groups (Recent and Popular, filtered by All, Perps or Spot), and the markets this browser picked last.
 * Every figure stays a decimal string: sorting compares scaled bigints (the kit's `sortRowsBy`), never floats.
 */
import { mul } from '@intafaced/money-math';
import type { SortState } from '@intafaced/ui/lit/templates';
import type { MarketRow } from '@intafaced/ui/lit';
import type { TickerRow } from '../../../data';
import type { VenueCandle } from '@intafaced/contracts/trade-venue-door';
import type { VenueMarket } from '../../../features/trade/venue-api';
import { displayAmount, formatAmount, parseAmount } from '../../../shared/money';
import { percentOf } from '../futures/venue-risk-logic';
import { dayMove, type QuoteRow } from './quotes/desk-quotes-state';
import type { DeskColumnKeys } from '../../../features/trade/venue/table-view';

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
 * venue doesn't publish, or that hasn't moved, is in neither. The rows keep the list's order: the desk's table sorts them.
 */
export function moversOf(rows: readonly DeskRow[], tab: 'gainers' | 'losers'): DeskRow[] {
  return rows.filter((r) => {
    const change = scaledOrNull(r.dayChangePct);
    if (change === null) return false;
    return tab === 'gainers' ? change > 0n : change < 0n;
  });
}

/** The order a movers tab opens in, until the person sorts by a header: biggest move first, by the exact decimal. */
export function moversOpening(tab: 'gainers' | 'losers'): SortState {
  return { columnId: 'dayChangePct', direction: tab === 'gainers' ? 'desc' : 'asc' };
}

/** One watchlist row: the kit's market row, with the venue's own figures behind it (plain decimals, for the sort). */
export interface DeskRow extends MarketRow {
  /** The venue's market, or null for a saved symbol the venue doesn't list now. */
  market: VenueMarket | null;
  /** A perpetual this desk trades: a pick opens it here. A spot pair opens its own desk; an unlisted one, nothing. */
  kind: 'perpetual' | 'spot' | 'unlisted';
  /** The venue's mark, or its last price where it publishes no mark (a spot pair). */
  mark: string | null;
  /** The price's move since its price 24 hours ago (the desk contract's `price24hAgo`), signed, in money and as a ratio; null where either is unknown. */
  dayChange: string | null;
  dayChangePct: string | null;
  /** The best bid and ask, from the desk contract's quotes (the snapshot, moved by the stream); null where unknown. */
  bid: string | null;
  ask: string | null;
  /** True where the venue has halted the market; null where its state is unknown. */
  halted: boolean | null;
  /** The value traded over the last 24 hours; null where the venue publishes none. */
  dayVolume: string | null;
  /** The funding rate per interval as a percent (`0.0013`), signed; null where the venue publishes none. */
  fundingPct: string | null;
  /** Open interest by value (its size at the mark), so one market compares with another; null where either is unknown. */
  openInterest: string | null;
}

export type Tickers = Readonly<Record<string, TickerRow>>;

/**
 * One row: the listing's market, its quote from the desk contract (last, bid, ask, the price 24 hours ago, halted), and the
 * venue ticker's traded value, which the contract's quotes don't carry.
 */
export function rowOf(symbol: string, listing: readonly VenueMarket[], tickers: Tickers = {}, quote?: QuoteRow): DeskRow {
  const market = listing.find((m) => m.symbol === symbol) ?? null;
  const fundingPct = market?.funding.known ? percentOf(market.funding.value.rate) : null;
  const openInterest = market ? openInterestValue(market) : null;
  const ticker = market ? tickers[symbol] : undefined;
  const q = market ? quote : undefined;
  const mark = market?.mark.known ? market.mark.value : (q?.last ?? null);
  const move = q ? dayMove(q) : null;
  return {
    id: symbol,
    symbol: market?.baseAsset ?? symbol,
    name: symbol,
    price: mark === null ? null : displayAmount(mark),
    change: null,
    market,
    kind: market ? market.kind : 'unlisted',
    mark,
    dayChange: move?.change ?? null,
    dayChangePct: move?.ratio ?? null,
    dayVolume: ticker?.quoteVolume24h ?? null,
    bid: q?.bid ?? null,
    ask: q?.ask ?? null,
    halted: q?.halted ?? null,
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
export function rowsOf(
  symbols: readonly string[],
  listing: readonly VenueMarket[],
  tickers: Tickers = {},
  quotes: readonly QuoteRow[] = [],
): DeskRow[] {
  const bySymbol = new Map(quotes.map((q) => [q.symbol, q]));
  return symbols.map((symbol) => rowOf(symbol, listing, tickers, bySymbol.get(symbol)));
}

/** The sortable and filterable columns: the market by its symbol, the figures by their exact values. */
export const DESK_ROW_KEYS: DeskColumnKeys<DeskRow> = {
  market: { type: 'text', value: (r) => r.id },
  dayChange: { type: 'decimal', value: (r) => r.dayChange },
  dayChangePct: { type: 'decimal', value: (r) => r.dayChangePct },
  price: { type: 'decimal', value: (r) => r.mark },
  dayVolume: { type: 'decimal', value: (r) => r.dayVolume },
  funding: { type: 'decimal', value: (r) => r.fundingPct },
  openInterest: { type: 'decimal', value: (r) => r.openInterest },
};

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
  /** With a query, every listed market it matches, the closest first; with none, every market when none is Popular. */
  matches: SearchHit[];
}

const hitOf = (m: VenueMarket): SearchHit => ({ symbol: m.symbol, base: m.baseAsset, kind: m.kind });
const POPULAR = 8;

/**
 * What the search panel shows. With no query: the markets picked here lately (Recent), then the venue's markets with the
 * most open interest by value (Popular, the venue's own size times its own mark; a market missing either is left out,
 * never ranked as zero), or, where none has any (spot pairs), every market in the venue's order.
 * With a query: every listed market whose symbol, coin or coin's plain name (`nameOf`) contains it, any case: the ones it
 * names whole first, then the ones it starts, each in the venue's order. The filter keeps perpetuals or spot pairs only.
 */
export function searchGroups(
  listing: readonly VenueMarket[],
  query: string,
  filter: SearchFilter,
  recent: readonly string[],
  nameOf: (base: string) => string | null = () => null,
): SearchGroups {
  const kept = listing.filter((m) => filter === 'all' || m.kind === filter);
  const needle = query.trim().toLowerCase();
  if (needle !== '') {
    const ranked = kept.map((m) => ({ m, rank: rankOf(m, needle, nameOf(m.baseAsset)) })).filter((r) => r.rank < NO_MATCH);
    return { recent: [], popular: [], matches: ranked.sort((a, b) => a.rank - b.rank).map((r) => hitOf(r.m)) };
  }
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

const NO_MATCH = 3;
/** How closely typed words (lower case) name a market: 0 whole, 1 its start, 2 inside it. A deployer's prefix (`xyz:GOLD`) may be left out. */
function rankOf(m: VenueMarket, needle: string, name: string | null): number {
  const names = [m.symbol, m.baseAsset, name ?? ''].flatMap((text) => {
    const whole = text.toLowerCase();
    return [whole, whole.slice(whole.indexOf(':') + 1)];
  });
  if (names.includes(needle)) return 0;
  if (names.some((text) => text.startsWith(needle))) return 1;
  return names.some((text) => text.includes(needle)) ? 2 : NO_MATCH;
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
