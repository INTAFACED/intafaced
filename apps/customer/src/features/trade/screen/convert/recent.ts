import type { ConvertHistoryRow } from '../../tool-api';

const RECENT_WINDOW_DAYS = 30;
const RECENT_FETCH = 100;
export const RECENT_SHOWN = 10;

const DAY_MS = 24 * 60 * 60 * 1000;

export function recentWindow(now: number): { from: string; to: string; limit: number } {
  return { from: new Date(now - RECENT_WINDOW_DAYS * DAY_MS).toISOString(), to: new Date(now).toISOString(), limit: RECENT_FETCH };
}

export function recentRows(rows: readonly ConvertHistoryRow[]): ConvertHistoryRow[] {
  return rows.filter((row) => row.lifecycle !== 'quoted' && row.lifecycle !== 'expired').slice(0, RECENT_SHOWN);
}

export function recentAt(row: Pick<ConvertHistoryRow, 'settledAt' | 'acceptedAt' | 'createdAt'>): string {
  return row.settledAt ?? row.acceptedAt ?? row.createdAt;
}
