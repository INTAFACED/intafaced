import { onLineBack } from '../shared/silent-line';
import { pageAway } from './page-away';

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
    const now = Date.now();
    // A page that Chrome opens ahead of somebody is awake: it reads all the time, and has missed nothing when they come.
    if (pageAway()) {
      if (!Number.isFinite(seenAt)) seenAt = now;
      return;
    }
    if (!readsShown) {
      seenAt = now;
      return;
    }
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
  const deaf = onLineBack(answeredAgain);
  return () => {
    clearInterval(timer);
    deaf();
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
let another: ReturnType<typeof setTimeout> | undefined;
/** Told at once, and then at most every five seconds. Our services come back one after the other: the last of them is told too. */
export function answeredAgain(): void {
  readArrived();
  const now = Date.now();
  const since = Math.abs(now - answeredAt);
  if (since < ANSWERED_AGAIN_MS) {
    clearTimeout(another);
    another = setTimeout(answeredAgain, ANSWERED_AGAIN_MS - since);
    return;
  }
  answeredAt = now;
  clearTimeout(another);
  tell('answered');
}
