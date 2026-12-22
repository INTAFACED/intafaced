import { useSyncExternalStore } from 'react';

export type LinkEvent = 'woke' | 'offline' | 'online' | 'answered';

const TICK_MS = 2_500;
const SLEPT_MS = 15_000;
const ANSWERED_AGAIN_MS = 5_000;

const listeners = new Set<(event: LinkEvent) => void>();
let stop: (() => void) | null = null;
let readsShown = false;

export function readArrived(): void {
  readsShown = true;
}

const tell = (event: LinkEvent) => {
  for (const listener of listeners) listener(event);
};

function start(): () => void {
  let seenAt = Infinity;
  const look = () => {
    if (!readsShown) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    const now = Date.now();
    const away = now - seenAt;
    seenAt = now;
    if (away >= SLEPT_MS) tell('woke');
  };
  const timer = setInterval(look, TICK_MS);
  const page = typeof document === 'undefined' ? null : document;
  const net = typeof window === 'undefined' ? null : window;
  const offline = () => tell('offline');
  const online = () => tell('online');
  page?.addEventListener('visibilitychange', look);
  net?.addEventListener('offline', offline);
  net?.addEventListener('online', online);
  return () => {
    clearInterval(timer);
    page?.removeEventListener('visibilitychange', look);
    net?.removeEventListener('offline', offline);
    net?.removeEventListener('online', online);
  };
}

export function watchLink(listener: (event: LinkEvent) => void): () => void {
  listeners.add(listener);
  stop ??= start();
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    stop?.();
    stop = null;
  };
}

let answeredAt = -Infinity;
export function answeredAgain(): void {
  readArrived();
  const now = Date.now();
  if (Math.abs(now - answeredAt) < ANSWERED_AGAIN_MS) return;
  answeredAt = now;
  tell('answered');
}

const isOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;

function onNetwork(changed: () => void): () => void {
  window.addEventListener('offline', changed);
  window.addEventListener('online', changed);
  return () => {
    window.removeEventListener('offline', changed);
    window.removeEventListener('online', changed);
  };
}

export function useOffline(): boolean {
  return useSyncExternalStore(onNetwork, isOffline, () => false);
}
