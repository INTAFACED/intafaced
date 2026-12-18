import { mul } from '@intafaced/money-math';
import type { SortState } from '@intafaced/ui/lit/templates';
import type { MarketRow } from '@intafaced/ui/lit';
import type { TickerRow } from '../../../../data';
import type { VenueCandle } from '@intafaced/contracts/trade-venue-door';
import type { VenueMarket } from '../../venue-api';
import { displayAmount, formatAmount, parseAmount } from '../../../../shared/money';
import { percentOf } from '../futures/venue-risk-logic';
import { dayMove, type QuoteRow } from './quotes/desk-quotes-state';
import type { DeskColumnKeys } from '../../venue/table-view';

export const PERPS_LIST = 'venue-perpetuals';
export const SPOT_LIST = 'venue-spot';
export const isVenueList = (id: string) => id === PERPS_LIST || id === SPOT_LIST;
export const deskPathOf = (kind: 'perpetual' | 'spot', symbol: string) =>
  `/trade/${kind === 'spot' ? 'spot' : 'futures'}/${encodeURIComponent(symbol)}`;

export type MarketsTab = 'all' | 'favourites' | 'gainers' | 'losers';
export const GAINERS_LIST = 'venue-gainers';
export const LOSERS_LIST = 'venue-losers';
export const FAVOURITES_LIST = 'own-favourites';

export function listOfTab(tab: MarketsTab, ownFirst: string | null, all: string = PERPS_LIST): string {
  if (tab === 'all') return all;
  if (tab === 'gainers') return GAINERS_LIST;
  if (tab === 'losers') return LOSERS_LIST;
  return ownFirst ?? FAVOURITES_LIST;
}

export function tabOf(list: string): MarketsTab {
  return isVenueList(list) ? 'all' : list === GAINERS_LIST ? 'gainers' : list === LOSERS_LIST ? 'losers' : 'favourites';
}

const scaledOrNull = (value: string | null): bigint | null => {
  if (value === null) return null;
  try {
    return parseAmount(value);
  } catch {
    return null;
  }
};

export function moversOf(rows: readonly DeskRow[], tab: 'gainers' | 'losers'): DeskRow[] {
  return rows.filter((r) => {
    const change = scaledOrNull(r.dayChangePct);
    if (change === null) return false;
    return tab === 'gainers' ? change > 0n : change < 0n;
  });
}

export function moversOpening(tab: 'gainers' | 'losers'): SortState {
  return { columnId: 'dayChangePct', direction: tab === 'gainers' ? 'desc' : 'asc' };
}

export interface DeskRow extends MarketRow {
  market: VenueMarket | null;
  kind: 'perpetual' | 'spot' | 'unlisted';
  mark: string | null;
  dayChange: string | null;
  dayChangePct: string | null;
  bid: string | null;
  ask: string | null;
  halted: boolean | null;
  dayVolume: string | null;
  fundingPct: string | null;
  openInterest: string | null;
}

export type Tickers = Readonly<Record<string, TickerRow>>;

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
export function hourlyFunding(market: VenueMarket): string | null {
  if (!market.funding.known) return null;
  const { rate, intervalSeconds } = market.funding.value;
  return formatAmount((parseAmount(rate) * HOUR_SECONDS) / BigInt(intervalSeconds));
}

export function rowsOf(
  symbols: readonly string[],
  listing: readonly VenueMarket[],
  tickers: Tickers = {},
  quotes: readonly QuoteRow[] = [],
): DeskRow[] {
  const bySymbol = new Map(quotes.map((q) => [q.symbol, q]));
  return symbols.map((symbol) => rowOf(symbol, listing, tickers, bySymbol.get(symbol)));
}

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

export interface DailyFigures {
  averageVolume: string | null;
  low: string | null;
  high: string | null;
}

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

export interface SearchHit {
  symbol: string;
  base: string;
  kind: 'perpetual' | 'spot';
}

export interface SearchGroups {
  recent: SearchHit[];
  popular: SearchHit[];
  matches: SearchHit[];
}

const MAJORS = ['BTC', 'ETH'];
const majorAt = (m: VenueMarket) => {
  const at = MAJORS.indexOf(m.baseAsset.toUpperCase());
  return at < 0 ? MAJORS.length : at;
};
export const majorsFirst = (markets: readonly VenueMarket[]): VenueMarket[] =>
  markets
    .map((m, at) => ({ m, at }))
    .sort((a, b) => majorAt(a.m) - majorAt(b.m) || a.at - b.at)
    .map(({ m }) => m);

const hitOf = (m: VenueMarket): SearchHit => ({ symbol: m.symbol, base: m.baseAsset, kind: m.kind });
const POPULAR = 8;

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
function rankOf(m: VenueMarket, needle: string, name: string | null): number {
  const names = [m.symbol, m.baseAsset, name ?? ''].flatMap((text) => {
    const whole = text.toLowerCase();
    return [whole, whole.slice(whole.indexOf(':') + 1)];
  });
  if (names.includes(needle)) return 0;
  if (names.some((text) => text.startsWith(needle))) return 1;
  return names.some((text) => text.includes(needle)) ? 2 : NO_MATCH;
}

function openInterestValue(m: VenueMarket): bigint | null {
  if (!m.openInterest?.known || !m.mark.known) return null;
  return mul(parseAmount(m.openInterest.value.size), parseAmount(m.mark.value));
}

const RECENT_KEY = 'intafaced.customer.perps.recent.v1';
const RECENT_MAX = 5;

export function readRecent(storage: Pick<Storage, 'getItem'> | null = safeStorage()): string[] {
  try {
    const raw = storage?.getItem(RECENT_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((s): s is string => typeof s === 'string').slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}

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
