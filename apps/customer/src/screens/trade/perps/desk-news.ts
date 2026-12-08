import { useSyncExternalStore } from 'react';
import { DESK_NEWS, type DeskNewsEntry } from './news-copy';

/** This device's note of the newest entry in the what's-new list it has opened: the entry's id. */
export const NEWS_SEEN_KEY = 'intafaced.desk.news-seen';

type Store = Pick<Storage, 'getItem' | 'setItem'>;

const listeners = new Set<() => void>();
/** What was opened on a device whose storage refuses a write: kept for this visit only. */
let unkept: string | null = null;

function safeStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** The id of the newest entry opened on this device, or null when none has been. */
export function readNewsSeen(storage: Store | null = safeStorage()): string | null {
  try {
    return storage?.getItem(NEWS_SEEN_KEY) ?? unkept;
  } catch {
    return unkept;
  }
}

/** Whether the list holds an entry newer than the one last opened on this device. */
export function newsUnseen(list: readonly DeskNewsEntry[] = DESK_NEWS, seen: string | null = readNewsSeen()): boolean {
  return list.length > 0 && list[0]!.id !== seen;
}

/** Notes that the list was opened with `list`'s newest entry at its top. */
export function markNewsSeen(list: readonly DeskNewsEntry[] = DESK_NEWS, storage: Store | null = safeStorage()): void {
  const newest = list[0];
  if (!newest) return;
  try {
    if (!storage) throw new Error('no storage');
    storage.setItem(NEWS_SEEN_KEY, newest.id);
  } catch {
    unkept = newest.id;
  }
  for (const changed of listeners) changed();
}

function subscribe(changed: () => void) {
  listeners.add(changed);
  if (typeof window !== 'undefined') window.addEventListener('storage', changed);
  return () => {
    listeners.delete(changed);
    if (typeof window !== 'undefined') window.removeEventListener('storage', changed);
  };
}

/** Whether the what's-new key shows its dot: an entry this device has not opened yet. */
export function useNewsUnseen(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => newsUnseen(),
    () => false,
  );
}
