import {
  SCREEN_COLUMNS,
  SCREEN_TIMEFRAMES,
  recordDigest,
  type SavedScreen,
  type WatchlistsValue,
} from '@intafaced/contracts/watchlists-preferences';
import type { MarketRow, TickerRow } from '../../../data';
import { dec, ratio, str, sub } from '../../../data/decimal';

export type ScreenColumn = (typeof SCREEN_COLUMNS)[number];
export type ScreenTimeframe = (typeof SCREEN_TIMEFRAMES)[number];
export type ScreenFilters = SavedScreen['filters'];
export type ScreenSort = NonNullable<SavedScreen['sort']>;
export type ScreenKind = NonNullable<ScreenFilters['kind']>;
export { SCREEN_TIMEFRAMES };

export const kindOf = (filters: ScreenFilters): ScreenKind => filters.kind ?? 'spot';

export const columnsFor = (kind: ScreenKind): ScreenColumn[] =>
  SCREEN_COLUMNS.filter((column) =>
    kind === 'spot' ? column !== 'funding' && column !== 'openInterest' : column !== 'high' && column !== 'low',
  );

export const SCREEN_STARTS = {
  gainers: { by: 'change', direction: 'desc' },
  losers: { by: 'change', direction: 'asc' },
  volume: { by: 'volume', direction: 'desc' },
  funding: { by: 'funding', direction: 'desc' },
} as const satisfies Record<string, ScreenSort>;
export type ScreenStart = keyof typeof SCREEN_STARTS;
const STARTS = Object.keys(SCREEN_STARTS) as ScreenStart[];

export const startOf = (sort: ScreenSort | undefined): ScreenStart | null =>
  STARTS.find((start) => SCREEN_STARTS[start].by === sort?.by && SCREEN_STARTS[start].direction === sort.direction) ?? null;

export const BLANK_FILTERS: ScreenFilters = {
  quote: null,
  changeMin: null,
  changeMax: null,
  volumeMin: null,
  lastMin: null,
  lastMax: null,
  universe: 'all',
  listId: null,
};

const DECIMAL = /^-?\d{1,18}(\.\d{1,18})?$/;
const TYPED = /^(-?)(\d+|\d{1,3}(?:,\d{3})+)(?:\.(\d+))?\s*([kmb%]?)$/i;
const ZEROS: Record<string, number> = { k: 3, m: 6, b: 9 };

function boundOf(text: string): string | null {
  const typed = TYPED.exec(text.trim());
  if (!typed) return null;
  const [, sign = '', whole = '', fraction = '', unit = ''] = typed;
  const zeros = ZEROS[unit.toLowerCase()] ?? 0;
  const digits = fraction.padEnd(zeros, '0');
  const int = `${whole.replaceAll(',', '')}${digits.slice(0, zeros)}`.replace(/^0+(?=\d)/, '');
  const rest = digits.slice(zeros);
  const plain = `${sign}${int}${rest === '' ? '' : `.${rest}`}`;
  return DECIMAL.test(plain) ? plain : null;
}

export const isBadBound = (text: string) => text.trim() !== '' && boundOf(text) === null;

const BOUNDS = [
  'changeMin',
  'changeMax',
  'volumeMin',
  'openInterestMin',
  'lastMin',
  'lastMax',
  'fundingMin',
  'fundingMax',
] as const satisfies readonly (keyof ScreenFilters)[];
export type BoundKey = (typeof BOUNDS)[number];
const PERPETUAL_ONLY: ReadonlySet<BoundKey> = new Set<BoundKey>(['fundingMin', 'fundingMax', 'openInterestMin']);
export const boundsFor = (kind: ScreenKind): BoundKey[] => BOUNDS.filter((key) => kind === 'perpetual' || !PERPETUAL_ONLY.has(key));
export const COMMON_BOUNDS: readonly BoundKey[] = boundsFor('spot');
export type Draft = Record<BoundKey, string> & { quote: string; over: string; kind: ScreenKind };

const eachBound = <V>(value: (key: BoundKey) => V) => Object.fromEntries(BOUNDS.map((key) => [key, value(key)])) as Record<BoundKey, V>;

export const draftOf = (filters: ScreenFilters): Draft => ({
  ...eachBound((key) => filters[key] ?? ''),
  quote: filters.quote ?? '',
  over: filters.universe === 'list' && filters.listId ? `list:${filters.listId}` : 'all',
  kind: kindOf(filters),
});

export const filtersOf = (draft: Draft): ScreenFilters => {
  const listId = draft.over.startsWith('list:') ? draft.over.slice(5) : null;
  const only = boundsFor(draft.kind).filter((key) => PERPETUAL_ONLY.has(key) && boundOf(draft[key]) !== null);
  return {
    quote: draft.quote === '' ? null : draft.quote,
    changeMin: boundOf(draft.changeMin),
    changeMax: boundOf(draft.changeMax),
    volumeMin: boundOf(draft.volumeMin),
    lastMin: boundOf(draft.lastMin),
    lastMax: boundOf(draft.lastMax),
    ...Object.fromEntries(only.map((key) => [key, boundOf(draft[key])])),
    universe: listId ? 'list' : 'all',
    listId,
    ...(draft.kind === 'perpetual' ? { kind: draft.kind } : {}),
  };
};

export type FilterPart = 'kind' | 'universe' | 'quote' | BoundKey;

export const partsSet = (filters: ScreenFilters): FilterPart[] => [
  ...(kindOf(filters) === 'spot' ? (['kind'] as const) : []),
  ...(filters.universe === 'list' ? (['universe'] as const) : []),
  ...(filters.quote === null ? [] : (['quote'] as const)),
  ...boundsFor(kindOf(filters)).filter((key) => (filters[key] ?? null) !== null),
];

export function withoutPart(filters: ScreenFilters, part: FilterPart): ScreenFilters {
  if (part === 'kind') return { ...filters, quote: null, kind: 'perpetual' };
  if (part === 'universe') return { ...filters, universe: 'all', listId: null };
  if (PERPETUAL_ONLY.has(part as BoundKey)) {
    const { [part as 'fundingMin']: _gone, ...rest } = filters;
    return rest;
  }
  return { ...filters, [part]: null };
}

type SavedScan = Omit<SavedScreen, 'id' | 'name'>;
const scanText = (scan: SavedScan): string => {
  const kind = kindOf(scan.filters);
  return JSON.stringify([
    kind,
    scan.filters.quote,
    scan.filters.universe,
    scan.filters.listId,
    boundsFor(kind).map((key) => scan.filters[key] ?? null),
    [...new Set(scan.columns)].filter((column) => columnsFor(kind).includes(column)),
    kind === 'spot' ? scan.changeTimeframe : null,
    scan.sort ? [scan.sort.by, scan.sort.direction] : null,
  ]);
};
export const sameScan = (a: SavedScan, b: SavedScan): boolean => scanText(a) === scanText(b);

export interface Row {
  market: MarketRow;
  ticker: TickerRow | undefined;
  funding?: string | null;
  openInterest?: string | null;
}

export const volumeOf = ({ ticker }: Row, kind: ScreenKind): string | null =>
  (kind === 'spot' ? ticker?.baseVolume24h : ticker?.quoteVolume24h) ?? null;

type FilterStep = 'universe' | 'quote' | BoundKey;

const points = (ratioText: string | null | undefined): bigint | null => {
  const value = dec(ratioText);
  return value === null ? null : value * 100n;
};

const above = (figure: bigint, bound: bigint) => figure > bound;
const below = (figure: bigint, bound: bigint) => figure < bound;
const BOUND_TESTS: Record<
  BoundKey,
  { figure: (row: Row, kind: ScreenKind) => bigint | null; fits: (figure: bigint, bound: bigint) => boolean }
> = {
  changeMin: { figure: (row) => points(row.ticker?.changePct24h), fits: above },
  changeMax: { figure: (row) => points(row.ticker?.changePct24h), fits: below },
  volumeMin: { figure: (row, kind) => dec(volumeOf(row, kind)), fits: above },
  lastMin: { figure: (row) => dec(row.ticker?.last), fits: (figure, bound) => figure >= bound },
  lastMax: { figure: (row) => dec(row.ticker?.last), fits: (figure, bound) => figure <= bound },
  fundingMin: { figure: (row) => points(row.funding), fits: above },
  fundingMax: { figure: (row) => points(row.funding), fits: below },
  openInterestMin: { figure: (row) => dec(row.openInterest), fits: above },
};

export function listSymbols(lists: WatchlistsValue, listId: string | null): string[] | null {
  const list = lists.find((item) => item.id === listId);
  return list ? list.sections.flatMap((section) => section.symbols) : null;
}

type Verdict = 'fits' | 'fails' | 'no-figure';

function judge(step: FilterStep, row: Row, filters: ScreenFilters, universe: ReadonlySet<string> | null): Verdict {
  if (step === 'universe') return universe === null || universe.has(row.market.symbol) ? 'fits' : 'fails';
  if (step === 'quote') return filters.quote === null || row.market.quote === filters.quote ? 'fits' : 'fails';
  const bound = dec(filters[step]);
  if (bound === null) return 'fits';
  const figure = BOUND_TESTS[step].figure(row, kindOf(filters));
  return figure === null ? 'no-figure' : BOUND_TESTS[step].fits(figure, bound) ? 'fits' : 'fails';
}

export interface Screened {
  rows: Row[];
  removedBy: FilterStep | null;
  noFigure: number;
}

export interface VenueFigures {
  funding?: Readonly<Record<string, string | null>>;
  openInterest?: Readonly<Record<string, string | null>>;
}

export const scannedRows = (
  markets: readonly MarketRow[],
  tickers: Readonly<Record<string, TickerRow>> | undefined,
  { funding = {}, openInterest = {} }: VenueFigures,
): Row[] =>
  markets.map((market) => ({
    market,
    ticker: tickers?.[market.symbol],
    funding: funding[market.symbol] ?? null,
    openInterest: openInterest[market.symbol] ?? null,
  }));

export function screen(
  markets: readonly MarketRow[],
  tickers: Readonly<Record<string, TickerRow>> | undefined,
  filters: ScreenFilters,
  universe: readonly string[] | null,
  figures: VenueFigures = {},
): Screened {
  const inList = universe === null ? null : new Set(universe);
  const steps: readonly FilterStep[] = ['universe', 'quote', ...boundsFor(kindOf(filters))];
  const all = scannedRows(markets, tickers, figures);
  const noFigure = all.filter((row) => {
    const verdicts = steps.map((step) => judge(step, row, filters, inList));
    return verdicts.includes('no-figure') && !verdicts.includes('fails');
  }).length;
  let rows = all;
  for (const step of steps) {
    const before = rows.length;
    rows = rows.filter((row) => judge(step, row, filters, inList) === 'fits');
    if (rows.length === 0) return { rows, removedBy: before > 0 ? step : 'universe', noFigure };
  }
  return { rows, removedBy: null, noFigure };
}

const TIMEFRAME_MS: Record<Exclude<ScreenTimeframe, '24h'>, number> = { '1h': 3_600_000, '4h': 14_400_000, '1d': 86_400_000 };
export const isCandleTimeframe = (tf: ScreenTimeframe): tf is Exclude<ScreenTimeframe, '24h'> => tf !== '24h';
const barStart = (tf: Exclude<ScreenTimeframe, '24h'>, nowMs: number) => Math.floor(nowMs / TIMEFRAME_MS[tf]) * TIMEFRAME_MS[tf];

export type CandleRow = readonly [number, string, string, string, string, string];

export function timeframeChange(
  candles: readonly CandleRow[],
  last: string | null | undefined,
  tf: Exclude<ScreenTimeframe, '24h'>,
  nowMs: number,
): string | null {
  const start = barStart(tf, nowMs);
  const before = candles.filter((candle) => candle[0] < start).at(-1);
  const close = dec(before?.[4]);
  const now = dec(last);
  if (!before || close === null || close <= 0n || now === null) return null;
  const change = ratio(sub(now, close), close);
  return change === null ? null : str(change);
}

export function screenId(name: string, taken: readonly SavedScreen[] = []): string {
  const key = name.trim().toLowerCase();
  const used = new Set(taken.map((item) => item.id));
  let id = `s-${recordDigest(key)}`;
  for (let n = 2; used.has(id); n += 1) id = `s-${recordDigest(`${key}#${n}`)}`;
  return id;
}

export const SCREEN_NAME_MAX = 60;

export function copyName(screens: readonly SavedScreen[], name: string, word: string): string {
  const stem = `${name.trim()} ${word}`;
  for (let n = 1; ; n += 1) {
    const tail = n === 1 ? '' : ` ${n}`;
    const candidate = `${stem.slice(0, SCREEN_NAME_MAX - tail.length).trim()}${tail}`;
    if (!findByName(screens, candidate)) return candidate;
  }
}

export const withoutScreen = (screens: readonly SavedScreen[], id: string): SavedScreen[] => screens.filter((item) => item.id !== id);

export function findByName(screens: readonly SavedScreen[], name: string): SavedScreen | undefined {
  const key = name.trim().toLowerCase();
  return screens.find((item) => item.name.trim().toLowerCase() === key);
}

export function withScreen(screens: readonly SavedScreen[], next: SavedScreen): SavedScreen[] {
  const at = screens.findIndex((item) => item.id === next.id);
  if (at < 0) return [...screens, next];
  return screens.map((item, index) => (index === at ? next : item));
}

function cell(value: string | null | undefined): string {
  const text = value ?? '';
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

const CSV_HEADER: Record<ScreenColumn, (tf: ScreenTimeframe) => string> = {
  last: () => 'last',
  change: (tf) => `change_pct_${tf}`,
  volume: () => 'volume_24h',
  high: () => 'high_24h',
  low: () => 'low_24h',
  funding: () => 'funding_1h',
  openInterest: () => 'open_interest',
};

export function resultsCsv(
  rows: readonly Row[],
  columns: readonly ScreenColumn[],
  tf: ScreenTimeframe,
  changeOf: (row: Row) => string | null,
  kind: ScreenKind = 'spot',
): string {
  const shown = columns.filter((column, index) => SCREEN_COLUMNS.includes(column) && columns.indexOf(column) === index);
  /** A stock's change counts from its exchange's last close, so the file says for each row what its change counts from. */
  const closes = tf === '24h' && rows.some((row) => row.ticker?.sinceClose);
  const header = (column: ScreenColumn) => (closes && column === 'change' ? 'change_pct,change_since' : CSV_HEADER[column](tf));
  const lines = [['symbol', ...shown.map(header)].join(',')];
  for (const row of rows) {
    const { ticker } = row;
    const value: Record<ScreenColumn, string | null | undefined> = {
      last: ticker?.last,
      change: changeOf(row),
      volume: volumeOf(row, kind),
      high: ticker?.high24h,
      low: ticker?.low24h,
      funding: row.funding,
      openInterest: row.openInterest,
    };
    const since = closes ? [ticker?.sinceClose?.at ?? '24h'] : [];
    const cells = shown.flatMap((column) => [value[column], ...(column === 'change' ? since : [])]);
    lines.push([row.market.symbol, ...cells].map(cell).join(','));
  }
  return `${lines.join('\n')}\n`;
}

export function resultsFileName(name: string | null): string {
  const stem = (name ?? 'results')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `screen-${stem || 'results'}.csv`;
}
