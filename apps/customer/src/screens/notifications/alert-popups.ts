/**
 * Which fired alerts pop up, and in which tab (#12909). An alert that fired shows once, in one tab, however many are open:
 * the first tab to claim its notification id under the browser's lock writes it to the shared list and shows it; every
 * other tab finds it there and stays quiet. Only an alert that fired in the last few minutes pops up, so opening the app
 * does not replay old ones (they stay in the bell and Notifications).
 */
import type { Notification } from './notify-api';

/** How often the app asks for unread fired alerts: with the 3 s sweep, the pop-up lands within 10 s of the cross. */
export const ALERT_POPUP_INTERVAL_MS = 4_000;
/** A fired alert older than this does not pop up (allows for a tab that was hidden and a clock a little off). */
export const ALERT_POPUP_FRESH_MS = 3 * 60_000;
/** How long a pop-up stays on screen unless dismissed. */
export const ALERT_POPUP_SHOW_MS = 15_000;
const SHOWN_KEY = 'intafaced:alert-popups-shown';
const SHOWN_KEEP = 100;

/** A fired alert's notification: price, funding, liquidation-proximity or whale (svc-notify `FIRE_COPY`). */
export function isFiredAlert(notification: Pick<Notification, 'kind'>): boolean {
  return /^alert\.[a-z_]+\.crossed$/.test(notification.kind);
}

/** The unread fired alerts recent enough to pop up, oldest first. */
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

/** True for the one tab that may show this alert; false when another tab (or this one) already has. */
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
