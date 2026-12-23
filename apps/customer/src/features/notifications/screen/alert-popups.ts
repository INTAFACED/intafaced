import { WAIT_LONGEST_MS } from '@intafaced/contracts/alert-wait';
import { num } from '../../../data/figures';
import type { Notification } from './notify-api';

export const ALERT_POPUP_INTERVAL_MS = 4_000;
export const ALERT_POPUP_HIDDEN_MS = 15_000;
export const ALERT_POPUP_FRESH_MS = 3 * 60_000;
export const ALERT_POPUP_SHOW_MS = 15_000;
export const ALERT_FIRED_HERE = 'intafaced:alert-fired';
const SHOWN_KEY = 'intafaced:alert-popups-shown';
const SHOWN_KEEP = 100;
const LOOKED_KEY = 'intafaced:alert-popups-looked';
const ON_SCREEN_MISSES = 3;

export function isFiredAlert(notification: Pick<Notification, 'kind'>): boolean {
  return /^alert\.[a-z_]+\.crossed$/.test(notification.kind);
}

/** What an order that waits has to say: that it happened, or that nobody could tell. */
export const isWaitNotice = (notification: Pick<Notification, 'kind'>): boolean => /^trade\.wait\.(ready|ended)$/.test(notification.kind);

const PRICE_SAID = /(?<![\w.])\d+(?:\.\d+)?(?![\w:-])/g;

export function withThousands(words: string, params: Notification['params']): string {
  const prices = [params.targetPrice, params.markPrice];
  return words.replace(PRICE_SAID, (said) => {
    const at = prices.indexOf(said);
    if (at < 0) return said;
    prices.splice(at, 1);
    return num.asSent(said);
  });
}

const oldestFirst = (a: Notification, b: Notification) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
const age = (n: Notification, now: number) => now - new Date(n.createdAt).getTime();

export function popupCandidates(items: readonly Notification[], now: number): Notification[] {
  return items.filter((n) => isFiredAlert(n) && n.readAt === null && age(n, now) <= ALERT_POPUP_FRESH_MS).sort(oldestFirst);
}

export function firedWhileAway(items: readonly Notification[], lookedAt: number | null, now: number): Notification[] {
  if (lookedAt === null) return [];
  const missed = (n: Notification) => age(n, now) > ALERT_POPUP_FRESH_MS && new Date(n.createdAt).getTime() > lookedAt;
  return items.filter((n) => isFiredAlert(n) && n.readAt === null && missed(n)).sort(oldestFirst);
}

/** A question stays a question: it is shown however long ago it was asked, until somebody read it. */
export const waitNotices = (items: readonly Notification[], now: number): Notification[] =>
  items.filter((n) => isWaitNotice(n) && n.readAt === null && age(n, now) <= WAIT_LONGEST_MS).sort(oldestFirst);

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

interface Looked {
  at: number;
  onScreenAt: number;
}

function readLooked(userId: string, store: PopupStore | null): Looked | null {
  try {
    const parsed: unknown = JSON.parse(store?.getItem(`${LOOKED_KEY}:${userId}`) ?? 'null');
    if (typeof parsed !== 'object' || parsed === null || !('at' in parsed) || !('onScreenAt' in parsed)) return null;
    const { at, onScreenAt } = parsed;
    return typeof at === 'number' && typeof onScreenAt === 'number' ? { at, onScreenAt } : null;
  } catch {
    return null;
  }
}

export function markLooked(userId: string, onScreen: boolean, now: number, store: PopupStore | null = browserStore()): number | null {
  const before = readLooked(userId, store);
  try {
    store?.setItem(`${LOOKED_KEY}:${userId}`, JSON.stringify({ at: now, onScreenAt: onScreen ? now : (before?.onScreenAt ?? 0) }));
  } catch {
    return before?.at ?? null;
  }
  return before?.at ?? null;
}

export function anotherTabShows(userId: string, now: number, store: PopupStore | null = browserStore()): boolean {
  const looked = readLooked(userId, store);
  return looked !== null && Math.abs(now - looked.onScreenAt) <= ON_SCREEN_MISSES * ALERT_POPUP_INTERVAL_MS;
}

function browserStore(): PopupStore | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}
