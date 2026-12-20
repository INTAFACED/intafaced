import type { Chip, Tab } from './select';

type StatusFilter = 'open' | 'all';
export type Density = 'comfortable' | 'compact';
interface ViewSort {
  columnId: SortColumnId;
  direction: 'asc' | 'desc';
}

const SORT_COLUMNS = ['name', 'last', 'change', 'bid', 'spread', 'high', 'volume'] as const;
export type SortColumnId = (typeof SORT_COLUMNS)[number];

export const isSortColumn = (id: string): id is SortColumnId => (SORT_COLUMNS as readonly string[]).includes(id);

const TABS: readonly Tab[] = ['favorites', 'all', 'spot', 'perps'];
const CHIPS: readonly Chip[] = ['all', 'gainers', 'losers', 'new'];
const STATUSES: readonly StatusFilter[] = ['open', 'all'];
const DENSITIES: readonly Density[] = ['comfortable', 'compact'];
const QUOTE = /^[A-Z0-9]{1,12}$/;

export interface ViewState {
  tab: Tab;
  chip: Chip;
  quote: string | null;
  status: StatusFilter;
  sort: ViewSort | null;
  density: Density | null;
}

export const DEFAULT_VIEW: ViewState = { tab: 'spot', chip: 'all', quote: null, status: 'open', sort: null, density: null };

export type ViewStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export const viewKey = (userId: string | null | undefined) => `markets-view:${userId ?? 'guest'}`;

export function browserStorage(): ViewStorage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

const oneOf = <T extends string>(list: readonly T[], value: unknown): T | null =>
  typeof value === 'string' && (list as readonly string[]).includes(value) ? (value as T) : null;

function sortOf(value: unknown): ViewSort | null {
  if (typeof value !== 'object' || value === null) return null;
  const { columnId, direction } = value as Record<string, unknown>;
  const id = oneOf(SORT_COLUMNS, columnId);
  const dir = oneOf(['asc', 'desc'] as const, direction);
  return id && dir ? { columnId: id, direction: dir } : null;
}

export function parseView(raw: unknown): ViewState {
  if (typeof raw !== 'object' || raw === null) return { ...DEFAULT_VIEW };
  const value = raw as Record<string, unknown>;
  return {
    tab: oneOf(TABS, value.tab) ?? DEFAULT_VIEW.tab,
    chip: oneOf(CHIPS, value.chip) ?? DEFAULT_VIEW.chip,
    quote: typeof value.quote === 'string' && QUOTE.test(value.quote) ? value.quote : null,
    status: oneOf(STATUSES, value.status) ?? DEFAULT_VIEW.status,
    sort: sortOf(value.sort),
    density: oneOf(DENSITIES, value.density),
  };
}

export function readView(storage: ViewStorage | null, key: string): ViewState {
  try {
    const text = storage?.getItem(key);
    return text ? parseView(JSON.parse(text)) : { ...DEFAULT_VIEW };
  } catch {
    return { ...DEFAULT_VIEW };
  }
}

export function writeView(storage: ViewStorage | null, key: string, view: ViewState): boolean {
  try {
    if (!storage) return false;
    storage.setItem(key, JSON.stringify(view));
    return true;
  } catch {
    return false;
  }
}

export function clearView(storage: ViewStorage | null, key: string): void {
  try {
    storage?.removeItem(key);
  } catch {}
}

export function applyAddress(view: ViewState, search: string): ViewState {
  const params = new URLSearchParams(search);
  const tab = oneOf(TABS, params.get('tab'));
  const chip = oneOf(CHIPS, params.get('filter'));
  const quote = params.get('quote')?.toUpperCase() ?? '';
  return { ...view, tab: tab ?? view.tab, chip: chip ?? view.chip, quote: QUOTE.test(quote) ? quote : view.quote };
}

export const queryFromAddress = (search: string) => new URLSearchParams(search).get('q') ?? '';

export interface MarketVisit {
  scope: string;
  view: ViewState;
  query: string;
  selected: string | null;
  focus: string | null;
  position: string | null;
}

export function marketVisit(scope: string, search: string, defaults: ViewState, saved?: Partial<MarketVisit>): MarketVisit {
  const back = saved?.scope === scope ? saved : undefined;
  return {
    scope,
    view: back?.view ? parseView(back.view) : applyAddress(defaults, search),
    query: typeof back?.query === 'string' ? back.query : queryFromAddress(search),
    selected:
      back && (typeof back.selected === 'string' || back.selected === null)
        ? back.selected
        : new URLSearchParams(search).get('market') || null,
    focus: typeof back?.focus === 'string' ? back.focus : null,
    position: typeof back?.position === 'string' ? back.position : null,
  };
}
