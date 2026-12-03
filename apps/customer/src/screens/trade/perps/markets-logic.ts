/**
 * The perp desk's markets column, without React: the rows a watchlist shows from the venue's listing, their sort, the
 * search panel's groups (Recent and Popular, filtered by All, Perps or Spot), and the markets this browser picked last.
 * Every figure stays a decimal string: sorting compares scaled bigints (the kit's `sortRows`), never floats.
 */
import { sortRows, type SortState } from '@intafaced/ui/lit/templates';
import type { MarketRow } from '@intafaced/ui/lit';
import type { VenueMarket } from '../../../features/trade/venue-api';
import { displayAmount, formatAmount, parseAmount } from '../../../shared/money';
import { percentOf } from '../futures/venue-risk-logic';

/** The list every person has: the perpetuals the venue lists here, in its order. Never stored, never edited. */
export const PERPS_LIST = 'venue-perpetuals';

/** One watchlist row: the kit's market row, with the venue's own figures behind it (plain decimals, for the sort). */
export interface DeskRow extends MarketRow {
  /** The venue's market, or null for a saved symbol the venue doesn't list now. */
  market: VenueMarket | null;
  /** A perpetual this desk trades: a pick opens it here. A spot pair opens its own desk; an unlisted one, nothing. */
  kind: 'perpetual' | 'spot' | 'unlisted';
  mark: string | null;
  /** The funding rate per interval as a percent (`0.0013`), signed; null where the venue publishes none. */
  fundingPct: string | null;
  /** Open interest in the base asset; null where the venue publishes none. */
  openInterest: string | null;
}

export function rowOf(symbol: string, listing: readonly VenueMarket[]): DeskRow {
  const market = listing.find((m) => m.symbol === symbol) ?? null;
  const mark = market?.mark.known ? market.mark.value : null;
  const fundingPct = market?.funding.known ? percentOf(market.funding.value.rate) : null;
  const openInterest = market?.openInterest?.known ? market.openInterest.value.size : null;
  return {
    id: symbol,
    symbol: market?.baseAsset ?? symbol,
    name: symbol,
    price: mark === null ? null : displayAmount(mark),
    change: null,
    market,
    kind: market ? market.kind : 'unlisted',
    mark,
    fundingPct,
    openInterest,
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
export function rowsOf(symbols: readonly string[], listing: readonly VenueMarket[]): DeskRow[] {
  return symbols.map((symbol) => rowOf(symbol, listing));
}

/** The sortable columns: the market by its symbol, the figures by their exact values. */
const SORTABLE = [
  { id: 'market', sortType: 'text' as const, sortValue: (r: DeskRow) => r.id },
  { id: 'price', sortType: 'decimal' as const, sortValue: (r: DeskRow) => r.mark },
  { id: 'funding', sortType: 'decimal' as const, sortValue: (r: DeskRow) => r.fundingPct },
  { id: 'openInterest', sortType: 'decimal' as const, sortValue: (r: DeskRow) => r.openInterest },
];

/** The rows in the sort asked for; with none, the list's own order. An unknown figure stays last both ways. */
export function sortDeskRows(rows: readonly DeskRow[], sort: SortState | null): DeskRow[] {
  return sortRows(rows, SORTABLE, sort);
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
  /** With a query: every listed market it matches, the venue's order. */
  matches: SearchHit[];
}

export const hitOf = (m: VenueMarket): SearchHit => ({ symbol: m.symbol, base: m.baseAsset, kind: m.kind });
const POPULAR = 8;

/**
 * What the search panel shows. With no query: the markets picked here lately (Recent), then the venue's markets with the
 * most open interest by value (Popular, the venue's own size times its own mark; a market missing either is left out,
 * never ranked as zero). With a query: every listed market whose symbol or base contains it, any case. The filter keeps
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
  return { recent: recentHits, popular: valued.slice(0, POPULAR).map((v) => hitOf(v.m)), matches: [] };
}

/** Open interest by value, exact (scaled bigint at the square of the money scale; compared, never shown). */
function openInterestValue(m: VenueMarket): bigint | null {
  if (!m.openInterest?.known || !m.mark.known) return null;
  return parseAmount(m.openInterest.value.size) * parseAmount(m.mark.value);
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
