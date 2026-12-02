/**
 * Futures job host skeleton (trade.futures residual).
 *
 * Wall-clock wrapper ONLY: runs injected tick callbacks on an interval.
 * Does NOT invent marks, rates, positions, or money. Callers pass fully
 * formed tick functions (e.g. () => runFundingTick(...)).
 *
 * Default: stopped. Ops enables intervals via env/config later.
 */
export interface JobHandle {
  /** Human name for logs. */
  name: string;
  stop(): void;
}

export interface JobHost {
  /** Schedule a tick. intervalMs must be > 0. */
  every(name: string, intervalMs: number, tick: () => void | Promise<void>): JobHandle;
  /** Stop all scheduled jobs. */
  stopAll(): void;
  /** Currently running job names. */
  list(): string[];
}

import { isRateLimitError } from '../venue/venue-capabilities.js';

/** Default cap on exponential backoff after consecutive HTTP 429 / rate-limit errors. */
const DEFAULT_MAX_RATE_LIMIT_BACKOFF_MS = 15 * 60_000;

export function createJobHost(opts?: {
  /** Inject setInterval/clearInterval for tests. */
  setIntervalFn?: typeof setInterval;
  clearIntervalFn?: typeof clearInterval;
  /** Clock (ms) for rate-limit backoff; injectable for tests. */
  now?: () => number;
  /** Maximum backoff window (ms) after repeated 429 failures. */
  maxRateLimitBackoffMs?: number;
  /** Called on tick rejection (never swallows invent). */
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
        if (running) return; // skip overlap — no invent backlog
        if (backoffUntil > now()) return; // rate-limit backoff after 429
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
