/**
 * Favourite markets: kept on the account (`trade.favorites`, the identity preferences door), so every device a person signs
 * in on shows the same stars (J-charts-desk-11, intafaced#12318). Until then a star lived only in the browser that set it.
 *
 * This browser keeps a copy under the old key (`trade-favorites:<userId>`, `guest` when signed out), shown until the
 * account answers and kept when it cannot be read. A signed-in person's first read carries a copy the account does not
 * have yet up to it once, so stars saved before this change are not lost. A star is shown at once and written with
 * compare-and-set on the version read (one rebase on a conflict); a write the account refuses puts the account's list back.
 * Signed out, the stars stay in this browser only. Storage can be missing or throw (private window, blocked site data);
 * every read and write is wrapped and the list then lives in memory for the tab.
 */
import { useCallback, useSyncExternalStore } from 'react';
import { z } from 'zod';
import { FAVORITES_NAMESPACE, favoritesPreferenceSchema, favoritesRequestId } from '@intafaced/contracts/favorites-preferences';
import { IDENTITY_PREFERENCES_GET, IDENTITY_PREFERENCES_SET } from '@intafaced/contracts/identity-preferences-procedures';
import { useSession } from '../features/session/session';
import { callAs, type ApiClient } from '../shared/api';
import { useEventListener } from '../shared/outside';

export const FAVORITES_KEY_PREFIX = 'trade-favorites:';
export const GUEST = 'guest';

export function favoritesKey(userId: string | null | undefined): string {
  return `${FAVORITES_KEY_PREFIX}${userId ?? GUEST}`;
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

function defaultStorage(): StorageLike | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** Keep only symbol strings, drop blanks and repeats, preserve order. */
export function cleanFavorites(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const symbol = item.trim();
    if (!symbol || seen.has(symbol)) continue;
    seen.add(symbol);
    out.push(symbol);
  }
  return out;
}

/** Tab-local copy used when storage is blocked, keyed like storage. */
const memory = new Map<string, string[]>();
const listeners = new Set<() => void>();
/** Stable snapshots per key so useSyncExternalStore does not loop. */
const snapshots = new Map<string, readonly string[]>();

function notify(): void {
  for (const listener of listeners) listener();
}

export function readFavorites(userId: string | null | undefined, storage: StorageLike | null = defaultStorage()): string[] {
  const key = favoritesKey(userId);
  try {
    const raw = storage?.getItem(key);
    if (raw !== null && raw !== undefined) return cleanFavorites(JSON.parse(raw));
  } catch {
    /* fall through to the in-tab copy */
  }
  return [...(memory.get(key) ?? [])];
}

export function writeFavorites(
  userId: string | null | undefined,
  symbols: readonly string[],
  storage: StorageLike | null = defaultStorage(),
): void {
  const key = favoritesKey(userId);
  const clean = cleanFavorites(symbols);
  memory.set(key, clean);
  try {
    storage?.setItem(key, JSON.stringify(clean));
  } catch {
    /* favourites stay available in this tab */
  }
  snapshots.delete(key);
  notify();
}

/** Add or remove a symbol; returns the new list. */
export function toggleFavorite(
  userId: string | null | undefined,
  symbol: string,
  storage: StorageLike | null = defaultStorage(),
): string[] {
  const current = readFavorites(userId, storage);
  const next = current.includes(symbol) ? current.filter((item) => item !== symbol) : [...current, symbol];
  writeFavorites(userId, next, storage);
  return next;
}

function snapshotFor(userId: string | null | undefined): readonly string[] {
  const key = favoritesKey(userId);
  const cached = snapshots.get(key);
  if (cached) return cached;
  const fresh = readFavorites(userId);
  snapshots.set(key, fresh);
  return fresh;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Forget cached snapshots and every account read (tests, and the cross-tab `storage` event). */
export function resetFavoritesCache(): void {
  snapshots.clear();
  memory.clear();
  accounts.clear();
  notify();
}

type Api = Pick<ApiClient, 'call'>;
const storedSchema = favoritesPreferenceSchema.extend({ outcome: z.literal('stored') });
const CONFLICT = 'preferences.version_conflict';

/** Per signed-in person: the account's record as last read or stored, and the one chain their writes run on. */
interface AccountState {
  record: { version: number; value: string[] } | null;
  chain: Promise<unknown>;
}
const accounts = new Map<string, AccountState>();

/** The account's list replaces this browser's copy, which then mirrors it. */
function adopt(userId: string, state: AccountState, version: number, value: readonly string[] | null): void {
  state.record = { version, value: cleanFavorites(value ?? []) };
  writeFavorites(userId, state.record.value);
}

async function readAccount(api: Api): Promise<{ version: number; value: string[] | null } | null> {
  const result = await callAs(api, IDENTITY_PREFERENCES_GET, { namespace: FAVORITES_NAMESPACE }, favoritesPreferenceSchema);
  return result.ok ? { version: result.data.version, value: result.data.value } : null;
}

/** Stores `update(latest)` with compare-and-set, rebasing once on a conflict; true when the account stored it. */
async function writeAccount(api: Api, userId: string, state: AccountState, update: (latest: string[]) => string[]): Promise<boolean> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (!state.record) return false;
    const value = cleanFavorites(update(state.record.value));
    const ifVersion = state.record.version;
    const result = await callAs(
      api,
      IDENTITY_PREFERENCES_SET,
      { namespace: FAVORITES_NAMESPACE, value, ifVersion, clientRequestId: favoritesRequestId(userId, ifVersion, value) },
      storedSchema,
    );
    if (result.ok) {
      adopt(userId, state, result.data.version, result.data.value);
      return true;
    }
    const conflict = result.status === 409 || result.code === 'CONFLICT' || result.message.includes(CONFLICT);
    const latest = await readAccount(api);
    if (latest) adopt(userId, state, latest.version, latest.value);
    if (!conflict || !latest) return false;
  }
  return false;
}

/** The account's list, read once per person; a copy only this browser holds is carried up to an account with none. */
export function syncAccount(api: Api, userId: string): AccountState {
  const known = accounts.get(userId);
  if (known) return known;
  const state: AccountState = { record: null, chain: Promise.resolve() };
  accounts.set(userId, state);
  state.chain = (async () => {
    const read = await readAccount(api);
    if (!read) {
      // Unread: this browser's copy stands, and the next screen that asks reads again.
      accounts.delete(userId);
      return;
    }
    const local = readFavorites(userId);
    state.record = { version: read.version, value: cleanFavorites(read.value ?? []) };
    if (read.value === null && local.length > 0) await writeAccount(api, userId, state, () => local);
    else adopt(userId, state, read.version, read.value);
  })();
  return state;
}

/** Star or unstar a market on the account: shown at once, and the account's list put back if the write is refused. */
export async function toggleOnAccount(api: Api, userId: string, symbol: string): Promise<void> {
  const state = syncAccount(api, userId);
  toggleFavorite(userId, symbol);
  const on = readFavorites(userId).includes(symbol);
  const run = state.chain.then(async () => {
    if (!state.record) return;
    const stored = await writeAccount(api, userId, state, (latest) =>
      on ? (latest.includes(symbol) ? latest : [...latest, symbol]) : latest.filter((item) => item !== symbol),
    );
    if (!stored && state.record) writeFavorites(userId, state.record.value);
  });
  state.chain = run.catch(() => undefined);
  await state.chain;
}

const SERVER_SNAPSHOT: readonly string[] = [];

export interface FavoritesApi {
  favorites: readonly string[];
  isFavorite: (symbol: string) => boolean;
  toggle: (symbol: string) => void;
}

/** Favourites for a user (pass the session's userId, or null when signed out): the account's when signed in. */
export function useFavorites(userId: string | null | undefined): FavoritesApi {
  const { api } = useSession();
  // Subscribing reads the account's list, once per person; every screen showing stars then reads it from the shared store.
  const subscribeAs = useCallback(
    (listener: () => void) => {
      if (userId) syncAccount(api, userId);
      return subscribe(listener);
    },
    [api, userId],
  );
  const favorites = useSyncExternalStore(
    subscribeAs,
    () => snapshotFor(userId),
    () => SERVER_SNAPSHOT,
  );
  // Another tab changed the list.
  useEventListener<StorageEvent>(typeof window === 'undefined' ? null : window, 'storage', (event) => {
    if (event.key === favoritesKey(userId)) {
      snapshots.delete(favoritesKey(userId));
      notify();
    }
  });
  const toggle = useCallback(
    (symbol: string) => void (userId ? toggleOnAccount(api, userId, symbol) : toggleFavorite(userId, symbol)),
    [api, userId],
  );
  return { favorites, isFavorite: (symbol) => favorites.includes(symbol), toggle };
}
