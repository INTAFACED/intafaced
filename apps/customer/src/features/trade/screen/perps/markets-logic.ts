import { mul } from '@intafaced/money-math';
import type { SortState } from '@intafaced/ui/lit/templates';
import type { MarketRow } from '@intafaced/ui/lit';
import { coinNameOf, coinSaidOf, matchOf, moveSince, plainName, plainWord, saidOf, type Match, type TickerRow } from '../../../../data';
import type { VenueCandle } from '@intafaced/contracts/trade-venue-door';
import type { VenueMarket } from '../../venue-api';
import { formatAmount, parseAmount } from '../../../../shared/money';
import { priceAtTick } from '../../venue/own-step';
import { percentOf } from '../futures/venue-risk-logic';
import type { QuoteRow } from './quotes/desk-quotes-state';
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
  dayOpen: string | null;
  bid: string | null;
  ask: string | null;
  halted: boolean | null;
  dayVolume: string | null;
  fundingPct: string | null;
  openInterest: string | null;
}

export type Tickers = Readonly<Record<string, TickerRow>>;

export function rowInDirection(rows: readonly DeskRow[], from: string, step: 1 | -1, kind: DeskRow['kind']): DeskRow | null {
  for (let at = rows.findIndex((r) => r.id === from) + step; at >= 0 && at < rows.length; at += step) {
    const row = rows[at]!;
    if (row.kind === kind) return row;
  }
  return null;
}

export function heldInPlace<Row extends { id: string }>(rows: readonly Row[], order: readonly string[] | null): readonly Row[] {
  if (order === null) return rows;
  const place = new Map(order.map((id, at) => [id, at]));
  if (rows.length !== order.length || rows.some((r) => !place.has(r.id))) return rows;
  return [...rows].sort((a, b) => place.get(a.id)! - place.get(b.id)!);
}

export interface TickedPrice {
  same: string;
  moved: string;
  way: 'up' | 'down' | null;
}

export function wayOf(before: string | null, after: string | null): TickedPrice['way'] {
  const [was, now] = [scaledOrNull(before), scaledOrNull(after)];
  if (was === null || now === null || was === now) return null;
  return now > was ? 'up' : 'down';
}

export function tickedPrice(shown: string, before: string, way: TickedPrice['way']): TickedPrice {
  if (way === null || before === shown) return { same: shown, moved: '', way: null };
  if (before.length !== shown.length) return { same: '', moved: shown, way };
  let at = 0;
  while (before[at] === shown[at]) at += 1;
  return { same: shown.slice(0, at), moved: shown.slice(at), way };
}

export function rowOf(symbol: string, listing: readonly VenueMarket[], tickers: Tickers = {}, quote?: QuoteRow): DeskRow {
  const market = listing.find((m) => m.symbol === symbol) ?? null;
  const fundingPct = market?.funding.known ? percentOf(market.funding.value.rate) : null;
  const openInterest = market ? openInterestValue(market) : null;
  const ticker = market ? tickers[symbol] : undefined;
  const q = market ? quote : undefined;
  const mark = market?.mark.known ? market.mark.value : (q?.last ?? null);
  const move = moveSince(ticker?.open24h, mark);
  return {
    id: symbol,
    symbol: market?.baseAsset ?? symbol,
    name: symbol,
    price: mark === null ? null : priceAtTick(mark, market?.tickSize),
    change: null,
    market,
    kind: market ? market.kind : 'unlisted',
    mark,
    dayChange: move?.change ?? ticker?.change24h ?? null,
    dayChangePct: move?.changePct ?? ticker?.changePct24h ?? null,
    dayOpen: ticker?.open24h ?? null,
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
  name: string | null;
}

export interface SearchGroups {
  recent: SearchHit[];
  popular: SearchHit[];
  matches: SearchHit[];
}

export interface MarketHits extends SearchGroups {
  held: SearchHit[];
  nearest: boolean;
}

export interface MarketAsk {
  query: string;
  filter: SearchFilter;
  recent: readonly string[];
  held?: readonly string[];
  desk?: 'perpetual' | 'spot' | null;
  nameOf?: (base: string) => string | null;
  busiest?: readonly string[];
  phone?: boolean;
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

const named = (m: VenueMarket) => ({ symbol: m.symbol, base: m.baseAsset, quote: m.quoteAsset, names: m.names });
const hitOf = (m: VenueMarket, phone = false): SearchHit => ({
  symbol: m.symbol,
  base: m.baseAsset,
  kind: m.kind,
  name: phone ? coinNameOf(m.baseAsset) : plainName(named(m)),
});
const POPULAR = 8;

export function searchGroups(
  listing: readonly VenueMarket[],
  query: string,
  filter: SearchFilter,
  recent: readonly string[],
  more: Pick<MarketAsk, 'nameOf' | 'busiest' | 'phone'> = {},
): SearchGroups {
  const { recent: picked, popular, matches } = marketHits(listing, { query, filter, recent, ...more });
  return { recent: picked, popular, matches };
}

const KIND_WORDS: Readonly<Record<string, 'perpetual' | 'spot'>> = {
  perp: 'perpetual',
  perps: 'perpetual',
  perpetual: 'perpetual',
  futures: 'perpetual',
  spot: 'spot',
};

function askedKind(query: string): { words: string; kind: 'perpetual' | 'spot' | null } {
  const words = query.trim().toLowerCase().split(/\s+/);
  const last = words.at(-1) ?? '';
  const kind = words.length > 1 ? (KIND_WORDS[last] ?? null) : null;
  return { words: (kind ? words.slice(0, -1) : words).join(' '), kind };
}

export function marketHits(
  listing: readonly VenueMarket[],
  { query, filter, recent, held = [], desk = null, nameOf = () => null, busiest = [], phone = false }: MarketAsk,
): MarketHits {
  const { words, kind } = askedKind(query);
  const kept = listing.filter((m) => (filter === 'all' || m.kind === filter) && (kind === null || m.kind === kind));
  const needle = plainWord(words);
  const drawn = (m: VenueMarket) => hitOf(m, phone);
  if (needle !== '') {
    const ranked = phone ? [] : busiest.length ? busiest : busiestFirst(kept);
    const trades = new Map(ranked.map((symbol, at) => [symbol, at]));
    const quiet = (m: VenueMarket) => trades.get(m.symbol) ?? trades.size;
    const place = (m: VenueMarket) =>
      (held.includes(m.symbol) ? 0 : recent.includes(m.symbol) ? 1 : 2) * 2 + (desk === null || m.kind === desk ? 0 : 1);
    const best = (score: (m: VenueMarket) => number, most: number) =>
      kept
        .map((m, at) => ({ m, at, score: score(m) }))
        .filter((r) => r.score < most)
        .sort((a, b) => a.score - b.score || place(a.m) - place(b.m) || quiet(a.m) - quiet(b.m) || a.at - b.at)
        .map((r) => drawn(r.m));
    const said = (m: VenueMarket) => (phone ? coinSaidOf(named(m)) : saidOf(named(m)));
    const spelled = best((m) => {
      const match = matchOf(named(m), words, { also: [nameOf(m.baseAsset)], said: said(m) });
      if (!phone) return NEAREST_FIRST.indexOf(match);
      if (match) return ON_PHONE[match];
      return matchOf(named(m), words) ? ON_PHONE_BY_A_NEWER_NAME : NO_MATCH;
    }, NO_MATCH);
    const matches =
      spelled.length > 0 ? spelled : best((m) => misspelling(needle, wordsOf(said(m), nameOf(m.baseAsset))), Infinity).slice(0, NEAREST);
    return { held: [], recent: [], popular: [], matches, nearest: spelled.length === 0 && matches.length > 0 };
  }
  const bySymbol = new Map(kept.map((m) => [m.symbol, m]));
  const listed = (symbols: readonly string[]) =>
    symbols.flatMap((symbol) => {
      const m = bySymbol.get(symbol);
      return m ? [drawn(m)] : [];
    });
  const others = kept.filter((m) => !held.includes(m.symbol));
  const valued = others.flatMap((m) => {
    const value = openInterestValue(m);
    return value === null ? [] : [{ m, value }];
  });
  valued.sort((a, b) => (a.value === b.value ? 0 : a.value > b.value ? -1 : 1));
  return {
    held: listed(held),
    recent: listed(recent.filter((symbol) => !held.includes(symbol))),
    popular: valued.slice(0, POPULAR).map((v) => drawn(v.m)),
    matches: valued.length === 0 ? others.map(drawn) : [],
    nearest: false,
  };
}

export function marketsToCompare(
  free: readonly { symbol: string }[],
  typed: string,
  listing: readonly VenueMarket[],
): Pick<SearchHit, 'symbol' | 'name'>[] {
  const listed = new Map(listing.map((m) => [m.symbol, m]));
  const { matches, nearest } = marketHits(
    free.flatMap(({ symbol }) => listed.get(symbol) ?? []),
    { query: typed, filter: 'all', recent: [] },
  );
  const byName = typed === '' || nearest ? [] : matches;
  const shown = new Set(byName.map(({ symbol }) => symbol));
  const byTicker = free.flatMap(({ symbol }) => {
    const m = listed.get(symbol);
    const holds = !shown.has(symbol) && symbol.toUpperCase().includes(typed.toUpperCase());
    return holds ? [{ symbol, name: m ? hitOf(m).name : null }] : [];
  });
  return [...byName, ...byTicker];
}

export function heldMarkets(
  listing: readonly VenueMarket[],
  account: {
    positions: readonly { symbol: string; size: string }[] | null;
    balances: readonly { asset: string; total: string }[] | null;
  },
): string[] {
  const some = (amount: string) => (scaledOrNull(amount) ?? 0n) !== 0n;
  const positions = (account.positions ?? []).filter((p) => some(p.size)).map((p) => p.symbol);
  const assets = new Set((account.balances ?? []).filter((b) => some(b.total)).map((b) => b.asset));
  const pairs = listing.filter((m) => m.kind === 'spot' && assets.has(m.baseAsset)).map((m) => m.symbol);
  return [...new Set([...positions, ...pairs])];
}

const NEAREST_FIRST: readonly Match[] = ['ticker', 'name', 'starts', 'holds', null];
const ON_PHONE: Readonly<Record<NonNullable<Match>, number>> = { ticker: 0, name: 0, starts: 1, holds: 2 };
const ON_PHONE_BY_A_NEWER_NAME = 3;
const NO_MATCH = 4;
const NEAREST = 6;

function wordsOf({ tickers, names, words }: ReturnType<typeof saidOf>, name: string | null): string[] {
  return [...tickers, ...names, ...words, name ?? ''].map(plainWord).filter((word) => word !== '');
}

const SWAPPED = 2;
const WRONG = 3;

function misspelling(typed: string, words: readonly string[]): number {
  if (typed.length < 3) return Infinity;
  const most = typed.length < 6 ? WRONG : 2 * WRONG;
  const costs = words.flatMap((word) => {
    const stillTyping =
      typed.length > 3 && word.length > typed.length ? [word.slice(0, typed.length), word.slice(0, typed.length + 1)] : [];
    return [word, ...stillTyping].map((one) => lettersOff(typed, one) + (one[0] === typed[0] ? 0 : 1));
  });
  const least = Math.min(Infinity, ...costs);
  return least <= most + 1 ? least : Infinity;
}

function lettersOff(a: string, b: string): number {
  const rows: number[][] = [Array.from({ length: b.length + 1 }, (_, j) => j * WRONG)];
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i * WRONG];
    for (let j = 1; j <= b.length; j += 1) {
      const same = a[i - 1] === b[j - 1];
      let cost = Math.min(rows[i - 1]![j]! + WRONG, row[j - 1]! + WRONG, rows[i - 1]![j - 1]! + (same ? 0 : WRONG));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cost = Math.min(cost, rows[i - 2]![j - 2]! + SWAPPED);
      row.push(cost);
    }
    rows.push(row);
  }
  return rows[a.length]![b.length]!;
}

export function busiestFirst(markets: readonly VenueMarket[], tickers: Tickers = {}): string[] {
  const volumes = markets.map((m) => scaledOrNull(tickers[m.symbol]?.quoteVolume24h ?? null));
  const held = markets.map(openInterestValue);
  const sizes = [volumes, held].find((read) => read.some((size) => size !== null));
  if (!sizes) return markets.map((m) => m.symbol);
  return markets
    .map((m, at) => ({ symbol: m.symbol, size: sizes[at] ?? 0n }))
    .filter(({ size }) => size > 0n)
    .sort((a, b) => (a.size === b.size ? 0 : a.size < b.size ? 1 : -1))
    .map(({ symbol }) => symbol);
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
