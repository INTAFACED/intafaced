import type { WatchlistsValue, WatchlistValue } from '@intafaced/contracts/watchlists-preferences';

export type WatchlistSection = WatchlistValue['sections'][number];
export type WatchlistFlag = NonNullable<WatchlistValue['flag']>;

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

export function deleteList(lists: WatchlistsValue, listId: string): WatchlistsValue {
  return lists.filter((list) => list.id !== listId);
}

export function defaultSectionOf(list: WatchlistValue): WatchlistSection {
  return list.sections[0]!;
}
