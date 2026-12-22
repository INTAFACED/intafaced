export type FeedState = 'live' | 'delayed' | 'stale' | 'no_ticks' | 'threshold_not_set';

export interface FeedRow {
  readonly symbol: string;
  readonly test: boolean;
  readonly lastTickAt: string | null;
  readonly ageSeconds: number | null;
  readonly state: FeedState;
}

export interface FeedListView {
  readonly asOf: string;
  readonly staleAgeSeconds: number | null;
  readonly delayedAgeSeconds: number | null;
  readonly watcher: { readonly intervalMs: number; readonly writing: boolean };
  readonly markets: readonly FeedRow[];
}

export const FEED_STATE_LABEL: Readonly<Record<FeedState, string>> = {
  live: 'live',
  delayed: 'delayed',
  stale: 'stale',
  no_ticks: 'no ticks',
  threshold_not_set: 'threshold not set',
};

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const str = (v: unknown): v is string => typeof v === 'string';
const intOrNull = (v: unknown): v is number | null => v === null || (typeof v === 'number' && Number.isInteger(v));
const STATES: readonly FeedState[] = ['live', 'delayed', 'stale', 'no_ticks', 'threshold_not_set'];

function parseRow(raw: unknown): FeedRow | null {
  if (!isObj(raw) || !str(raw.symbol) || typeof raw.test !== 'boolean') return null;
  if (!(raw.lastTickAt === null || str(raw.lastTickAt)) || !intOrNull(raw.ageSeconds)) return null;
  if (!STATES.includes(raw.state as FeedState)) return null;
  return {
    symbol: raw.symbol,
    test: raw.test,
    lastTickAt: raw.lastTickAt as string | null,
    ageSeconds: raw.ageSeconds as number | null,
    state: raw.state as FeedState,
  };
}

export function parseFeedListView(raw: unknown): FeedListView | null {
  if (!isObj(raw) || !str(raw.asOf) || !intOrNull(raw.staleAgeSeconds) || !intOrNull(raw.delayedAgeSeconds) || !Array.isArray(raw.markets))
    return null;
  const w = raw.watcher;
  if (!isObj(w) || typeof w.intervalMs !== 'number' || typeof w.writing !== 'boolean') return null;
  const markets = raw.markets.map(parseRow);
  if (markets.some((m) => m === null)) return null;
  return {
    asOf: raw.asOf,
    staleAgeSeconds: raw.staleAgeSeconds as number | null,
    delayedAgeSeconds: raw.delayedAgeSeconds as number | null,
    watcher: { intervalMs: w.intervalMs, writing: w.writing },
    markets: markets as FeedRow[],
  };
}

export const utcSecond = (iso: string): string => `${iso.slice(0, 19).replace('T', ' ')} UTC`;
