import { PROTOCOL_WATCH_MAX } from '@intafaced/contracts/protocol-watch-preferences';

export const TOKEN_WINDOWS = ['5m', '1h', '6h', '24h'] as const;
export type TokenWindow = (typeof TOKEN_WINDOWS)[number];
export const DEFAULT_WINDOW: TokenWindow = '1h';

const WINDOW_KEY = 'intafaced.tokens.window';
const WATCHLIST_KEY = 'intafaced.tokens.watchlist';

function store(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readWindow(): TokenWindow {
  try {
    const saved = store()?.getItem(WINDOW_KEY);
    return TOKEN_WINDOWS.find((entry) => entry === saved) ?? DEFAULT_WINDOW;
  } catch {
    return DEFAULT_WINDOW;
  }
}

export function saveWindow(value: TokenWindow): void {
  try {
    store()?.setItem(WINDOW_KEY, value);
  } catch {
  }
}

export function readWatchlist(): string[] | null {
  const storage = store();
  if (!storage) return null;
  let raw: string | null;
  try {
    raw = storage.getItem(WATCHLIST_KEY);
  } catch {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(raw ?? '[]');
    return Array.isArray(parsed)
      ? parsed.filter((entry): entry is string => typeof entry === 'string' && /^0x[0-9a-f]{40}$/.test(entry))
      : [];
  } catch {
    return [];
  }
}

export type WatchlistWrite = { ok: true; list: string[] } | { ok: false; reason: 'blocked' | 'not_saved' | 'full' };

function writeWatchlist(change: (list: string[]) => string[]): WatchlistWrite {
  const list = readWatchlist();
  const storage = store();
  if (list === null || storage === null) return { ok: false, reason: 'blocked' };
  const next = change(list);
  if (next.length > PROTOCOL_WATCH_MAX) return { ok: false, reason: 'full' };
  try {
    storage.setItem(WATCHLIST_KEY, JSON.stringify(next));
    return { ok: true, list: next };
  } catch {
    return { ok: false, reason: 'not_saved' };
  }
}

export const addToWatchlist = (address: string): WatchlistWrite =>
  writeWatchlist((list) => (list.includes(address.toLowerCase()) ? list : [...list, address.toLowerCase()]));

export const removeFromWatchlist = (address: string): WatchlistWrite =>
  writeWatchlist((list) => list.filter((entry) => entry !== address.toLowerCase()));
