import {
  SAVED_SCREENS_NAMESPACE,
  WATCHLISTS_NAMESPACE,
  savedScreensValueSchema,
  watchlistsValueSchema,
  type SavedScreensValue,
  type WatchlistsValue,
} from '@intafaced/contracts/watchlists-preferences';
import { PREFERENCES_VALUE_INVALID } from './preference-codes.js';

export { SAVED_SCREENS_NAMESPACE, WATCHLISTS_NAMESPACE };

const WATCHLIST_LIST_CAP_UNSET = 'identity.watchlist_list_cap_unset' as const;
const WATCHLIST_SYMBOL_CAP_UNSET = 'identity.watchlist_symbol_cap_unset' as const;
const WATCHLIST_CAP_EXCEEDED = 'identity.watchlist_cap_exceeded' as const;
const SAVED_SCREEN_CAP_UNSET = 'identity.saved_screen_cap_unset' as const;
const SAVED_SCREEN_CAP_EXCEEDED = 'identity.saved_screen_cap_exceeded' as const;

export interface WatchlistCaps {
  readonly listCap: number | null;
  readonly symbolCap: number | null;
  readonly savedScreenCap: number | null;
}
export const NO_WATCHLIST_CAPS: WatchlistCaps = { listCap: null, symbolCap: null, savedScreenCap: null };

function refuse(code: string): never {
  const error = new Error(code);
  (error as Error & { code: string }).code = code;
  throw error;
}

export function parseWatchlistsShape(value: unknown): WatchlistsValue {
  const parsed = watchlistsValueSchema.safeParse(value);
  if (!parsed.success) refuse(PREFERENCES_VALUE_INVALID);
  return parsed.data;
}

export function parseSavedScreensShape(value: unknown): SavedScreensValue {
  const parsed = savedScreensValueSchema.safeParse(value);
  if (!parsed.success) refuse(PREFERENCES_VALUE_INVALID);
  return parsed.data;
}

function symbolCount(list: WatchlistsValue[number] | undefined): number {
  return list ? list.sections.reduce((count, section) => count + section.symbols.length, 0) : 0;
}

export function checkWatchlistGrowth(next: WatchlistsValue, stored: WatchlistsValue | null, caps: WatchlistCaps): void {
  const before = stored ?? [];
  if (next.length > before.length) {
    if (caps.listCap === null) refuse(WATCHLIST_LIST_CAP_UNSET);
    if (next.length > caps.listCap) refuse(WATCHLIST_CAP_EXCEEDED);
  }
  for (const list of next) {
    const grew = symbolCount(list) - symbolCount(before.find((item) => item.id === list.id));
    if (grew <= 0) continue;
    if (caps.symbolCap === null) refuse(WATCHLIST_SYMBOL_CAP_UNSET);
    if (symbolCount(list) > caps.symbolCap) refuse(WATCHLIST_CAP_EXCEEDED);
  }
}

export function checkSavedScreenGrowth(next: SavedScreensValue, stored: SavedScreensValue | null, caps: WatchlistCaps): void {
  const before = stored?.length ?? 0;
  if (next.length <= before) return;
  if (caps.savedScreenCap === null) refuse(SAVED_SCREEN_CAP_UNSET);
  if (next.length > caps.savedScreenCap) refuse(SAVED_SCREEN_CAP_EXCEEDED);
}
