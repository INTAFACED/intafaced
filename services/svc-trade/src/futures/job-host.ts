export interface JobHandle {
  name: string;
  stop(): void;
}

export interface JobHost {
  every(name: string, intervalMs: number, tick: () => void | Promise<void>): JobHandle;
  stopAll(): void;
  list(): string[];
}

import { isRateLimitError } from '../venue/venue-capabilities.js';

const DEFAULT_MAX_RATE_LIMIT_BACKOFF_MS = 15 * 60_000;

export function createJobHost(opts?: {
  setIntervalFn?: typeof setInterval;
  clearIntervalFn?: typeof clearInterval;
  now?: () => number;
  maxRateLimitBackoffMs?: number;
  onError?: (name: string, err: unknown) => void;
}): JobHost {
  const setI = opts?.setIntervalFn ?? setInterval;
  const clearI = opts?.clearIntervalFn ?? clearInterval;
  const now = opts?.now ?? Date.now;
  const onError = opts?.onError ?? ((name, err) => console.error(`[job-host] ${name}`, err));
  const timers = new Map<string, ReturnType<typeof setInterval>>();

  return {
    every(name, intervalMs, tick) {
      if (!name.trim()) throw new Error('job name required');
      if (!Number.isFinite(intervalMs) || intervalMs <= 0) throw new Error('intervalMs must be > 0');
      if (timers.has(name)) throw new Error(`job already scheduled: ${name}`);

      const maxBackoffMs = opts?.maxRateLimitBackoffMs ?? Math.max(intervalMs * 16, DEFAULT_MAX_RATE_LIMIT_BACKOFF_MS);
      let running = false;
      let rateLimitStreak = 0;
      let backoffUntil = 0;
      const id = setI(() => {
        if (running) return;
        if (backoffUntil > now()) return;
        running = true;
        return Promise.resolve()
          .then(() => tick())
          .then(
            () => {
              rateLimitStreak = 0;
              backoffUntil = 0;
            },
            (err) => {
              if (isRateLimitError(err)) {
                rateLimitStreak += 1;
                const waitMs = Math.min(intervalMs * 2 ** rateLimitStreak, maxBackoffMs);
                backoffUntil = now() + waitMs;
              }
              onError(name, err);
            },
          )
          .finally(() => {
            running = false;
          });
      }, intervalMs);

      timers.set(name, id);
      return {
        name,
        stop() {
          const t = timers.get(name);
          if (t != null) {
            clearI(t);
            timers.delete(name);
          }
        },
      };
    },
    stopAll() {
      for (const [name, t] of timers) {
        clearI(t);
        timers.delete(name);
      }
    },
    list() {
      return [...timers.keys()];
    },
  };
}
