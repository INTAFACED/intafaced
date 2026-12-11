import type { Notification } from './notify-api';

export const ALERT_POPUP_INTERVAL_MS = 4_000;
export const ALERT_POPUP_FRESH_MS = 3 * 60_000;
export const ALERT_POPUP_SHOW_MS = 15_000;
const SHOWN_KEY = 'intafaced:alert-popups-shown';
const SHOWN_KEEP = 100;

export function isFiredAlert(notification: Pick<Notification, 'kind'>): boolean {
  return /^alert\.[a-z_]+\.crossed$/.test(notification.kind);
}

export function popupCandidates(items: readonly Notification[], now: number): Notification[] {
  return items
    .filter((n) => isFiredAlert(n) && n.readAt === null && now - new Date(n.createdAt).getTime() <= ALERT_POPUP_FRESH_MS)
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
}

export interface PopupStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}
export type RunLocked = (name: string, run: () => boolean) => Promise<boolean>;

const browserLock: RunLocked = async (name, run) => {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  if (!locks) return run();
  return locks.request(name, () => run());
};

function readShown(store: PopupStore): string[] {
  try {
    const parsed: unknown = JSON.parse(store.getItem(SHOWN_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

export function claimPopup(id: string, store: PopupStore | null = browserStore(), lock: RunLocked = browserLock): Promise<boolean> {
  if (!store) return Promise.resolve(true);
  return lock(SHOWN_KEY, () => {
    const shown = readShown(store);
    if (shown.includes(id)) return false;
    try {
      store.setItem(SHOWN_KEY, JSON.stringify([...shown, id].slice(-SHOWN_KEEP)));
    } catch {
      return true;
    }
    return true;
  });
}

function browserStore(): PopupStore | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}
