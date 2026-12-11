import { useSyncExternalStore } from 'react';
import { DESK_NEWS, type DeskNewsEntry } from './news-copy';

const NEWS_SEEN_KEY = 'intafaced.desk.news-seen';

type Store = Pick<Storage, 'getItem' | 'setItem'>;

const listeners = new Set<() => void>();
let unkept: string | null = null;

function safeStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function readNewsSeen(storage: Store | null = safeStorage()): string | null {
  try {
    return storage?.getItem(NEWS_SEEN_KEY) ?? unkept;
  } catch {
    return unkept;
  }
}

function newsUnseen(list: readonly DeskNewsEntry[] = DESK_NEWS, seen: string | null = readNewsSeen()): boolean {
  return list.length > 0 && list[0]!.id !== seen;
}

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

export function useNewsUnseen(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => newsUnseen(),
    () => false,
  );
}
