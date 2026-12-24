import type { WatchlistsValue, WatchlistValue } from '@intafaced/contracts/watchlists-preferences';
import { type MarketRow, type TickerRow } from '../../data/types';
import { compareDecimal } from '../../data/decimal';

export type WatchlistSection = WatchlistValue['sections'][number];
export type WatchlistFlag = NonNullable<WatchlistValue['flag']>;

export const WATCHLIST_FLAG_IDS: readonly WatchlistFlag[] = ['red', 'amber', 'green', 'blue'];

export const WATCHLIST_COLUMNS = ['symbol', 'last', 'change', 'high', 'low', 'volume'] as const;
export type WatchlistColumn = (typeof WATCHLIST_COLUMNS)[number];
type SortDirection = 'asc' | 'desc';
export interface SortState {
  column: WatchlistColumn;
  direction: SortDirection;
}

function slugId(name: string, taken: ReadonlySet<string>): string {
  const base =
    name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 36) || 'list';
  let candidate = base;
  for (let n = 2; taken.has(candidate); n += 1) candidate = `${base}-${n}`;
  return candidate;
}

export function symbolsOf(list: WatchlistValue): string[] {
  return list.sections.flatMap((section) => section.symbols);
}

export function hasSymbol(list: WatchlistValue, symbol: string): boolean {
  return symbolsOf(list).includes(symbol);
}

export function createList(lists: WatchlistsValue, name: string, flag: WatchlistFlag | null = null): WatchlistsValue {
  const trimmed = name.trim();
  const taken = new Set(lists.map((list) => list.id));
  const list: WatchlistValue = {
    id: slugId(trimmed, taken),
    name: trimmed,
    flag,
    sections: [{ id: 'main', title: 'Main', collapsed: false, symbols: [] }],
  };
  return [...lists, list];
}

function mapList(lists: WatchlistsValue, listId: string, change: (list: WatchlistValue) => WatchlistValue): WatchlistsValue {
  return lists.map((list) => (list.id === listId ? change(list) : list));
}

export function addSymbol(lists: WatchlistsValue, listId: string, sectionId: string, symbol: string): WatchlistsValue {
  return mapList(lists, listId, (list) => {
    if (hasSymbol(list, symbol)) return list;
    return {
      ...list,
      sections: list.sections.map((section) =>
        section.id === sectionId ? { ...section, symbols: [...section.symbols, symbol] } : section,
      ),
    };
  });
}

export function renameList(lists: WatchlistsValue, listId: string, name: string): WatchlistsValue {
  return mapList(lists, listId, (list) => ({ ...list, name: name.trim() }));
}

export function removeSymbol(lists: WatchlistsValue, listId: string, symbol: string): WatchlistsValue {
  return mapList(lists, listId, (list) => ({
    ...list,
    sections: list.sections.map((section) => ({ ...section, symbols: section.symbols.filter((item) => item !== symbol) })),
  }));
}

export function moveSymbol(lists: WatchlistsValue, listId: string, symbol: string, by: 1 | -1): WatchlistsValue {
  return mapList(lists, listId, (list) => {
    const all = symbolsOf(list);
    const other = all.includes(symbol) ? all[all.indexOf(symbol) + by] : undefined;
    if (other === undefined) return list;
    const swapped = (item: string) => (item === symbol ? other : item === other ? symbol : item);
    return { ...list, sections: list.sections.map((section) => ({ ...section, symbols: section.symbols.map(swapped) })) };
  });
}

export function placeSymbol(
  lists: WatchlistsValue,
  listId: string,
  { symbol, target, after }: { symbol: string; target: string; after: boolean },
): WatchlistsValue {
  return mapList(lists, listId, (list) => {
    if (symbol === target || !hasSymbol(list, symbol) || !hasSymbol(list, target)) return list;
    return {
      ...list,
      sections: list.sections.map((section) => {
        const rest = section.symbols.filter((item) => item !== symbol);
        if (!rest.includes(target)) return { ...section, symbols: rest };
        rest.splice(rest.indexOf(target) + (after ? 1 : 0), 0, symbol);
        return { ...section, symbols: rest };
      }),
    };
  });
}

export function putSymbolBack(
  lists: WatchlistsValue,
  listId: string,
  symbol: string,
  was: { sectionId: string; at: number },
): WatchlistsValue {
  return mapList(lists, listId, (list) => {
    if (hasSymbol(list, symbol)) return list;
    const into = list.sections.find((section) => section.id === was.sectionId) ?? list.sections[0]!;
    const symbols = [...into.symbols];
    symbols.splice(was.at, 0, symbol);
    return { ...list, sections: list.sections.map((section) => (section === into ? { ...section, symbols } : section)) };
  });
}

export function placeOf(list: WatchlistValue, symbol: string): { sectionId: string; at: number } | null {
  const section = list.sections.find((one) => one.symbols.includes(symbol));
  return section ? { sectionId: section.id, at: section.symbols.indexOf(symbol) } : null;
}

export function deleteList(lists: WatchlistsValue, listId: string): WatchlistsValue {
  return lists.filter((list) => list.id !== listId);
}

export function putListBack(lists: WatchlistsValue, list: WatchlistValue, at: number): WatchlistsValue {
  if (lists.some((one) => one.id === list.id)) return lists;
  return [...lists.slice(0, at), list, ...lists.slice(at)];
}

export function addSection(lists: WatchlistsValue, listId: string, title: string): WatchlistsValue {
  return mapList(lists, listId, (list) => {
    const taken = new Set(list.sections.map((section) => section.id));
    const section: WatchlistSection = { id: slugId(title, taken), title: title.trim(), collapsed: false, symbols: [] };
    return { ...list, sections: [...list.sections, section] };
  });
}

export function setSectionCollapsed(lists: WatchlistsValue, listId: string, sectionId: string, collapsed: boolean): WatchlistsValue {
  return mapList(lists, listId, (list) => ({
    ...list,
    sections: list.sections.map((section) => (section.id === sectionId ? { ...section, collapsed } : section)),
  }));
}

export function setFlag(lists: WatchlistsValue, listId: string, flag: WatchlistFlag | null): WatchlistsValue {
  return mapList(lists, listId, (list) => ({ ...list, flag }));
}

export function defaultSectionOf(list: WatchlistValue): WatchlistSection {
  return list.sections[0]!;
}

export interface WatchRow {
  symbol: string;
  market: MarketRow | undefined;
  ticker: TickerRow | undefined;
}

export function rowsOf(
  section: WatchlistSection,
  markets: readonly MarketRow[],
  tickers: Readonly<Record<string, TickerRow>> | undefined,
): WatchRow[] {
  const byName = new Map(markets.map((market) => [market.symbol, market]));
  return section.symbols.map((symbol) => ({ symbol, market: byName.get(symbol), ticker: tickers?.[symbol] }));
}

const numericField: Record<Exclude<WatchlistColumn, 'symbol'>, (row: WatchRow) => string | null> = {
  last: (row) => row.ticker?.last ?? null,
  change: (row) => row.ticker?.changePct24h ?? null,
  high: (row) => row.ticker?.high24h ?? null,
  low: (row) => row.ticker?.low24h ?? null,
  volume: (row) => row.ticker?.baseVolume24h ?? null,
};

export function sortRows(rows: readonly WatchRow[], sort: SortState | null): WatchRow[] {
  if (!sort) return [...rows];
  const sign = sort.direction === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    if (sort.column === 'symbol') return sign * a.symbol.localeCompare(b.symbol, 'en');
    const left = numericField[sort.column](a);
    const right = numericField[sort.column](b);
    if (left === null && right === null) return a.symbol.localeCompare(b.symbol, 'en');
    if (left === null) return 1;
    if (right === null) return -1;
    return sign * (compareDecimal(left, right) ?? 0) || a.symbol.localeCompare(b.symbol, 'en');
  });
}

export function nextSort(current: SortState | null, column: WatchlistColumn): SortState | null {
  if (!current || current.column !== column) return { column, direction: 'asc' };
  if (current.direction === 'asc') return { column, direction: 'desc' };
  return null;
}

export type QuoteState = 'live' | 'no-data';
export function quoteState(ticker: TickerRow | undefined): QuoteState {
  return ticker && ticker.last !== null ? 'live' : 'no-data';
}

export function searchMarkets(markets: readonly MarketRow[], query: string, limit = 8): MarketRow[] {
  const needle = query.trim().toUpperCase().replace('-', '/');
  if (!needle) return [];
  const starts: MarketRow[] = [];
  const contains: MarketRow[] = [];
  for (const market of markets) {
    const symbol = market.symbol.toUpperCase();
    if (symbol.startsWith(needle) || market.base.toUpperCase().startsWith(needle)) starts.push(market);
    else if (symbol.includes(needle)) contains.push(market);
  }
  return [...starts, ...contains].slice(0, limit);
}

export function listedSymbol(markets: readonly MarketRow[], typed: string): MarketRow | undefined {
  const exact = typed.trim();
  const upper = exact.toUpperCase();
  const swapped = upper.replace('-', '/');
  return (
    markets.find((market) => market.symbol === exact) ??
    markets.find((market) => market.symbol.toUpperCase() === upper) ??
    markets.find((market) => market.symbol.toUpperCase() === swapped)
  );
}
