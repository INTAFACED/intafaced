import { AsyncLocalStorage } from 'node:async_hooks';
import { isRateLimitError } from '../venue/venue-capabilities.js';

export interface JobHandle {
  name: string;
  stop(): void;
}

export interface JobHost {
  every(name: string, intervalMs: number, tick: () => void | Promise<void>): JobHandle;
  stopAll(): void;
  list(): string[];
}

const DEFAULT_MAX_RATE_LIMIT_BACKOFF_MS = 15 * 60_000;
const DEFAULT_MAX_IDLE_MS = 30_000;

interface TickContext {
  idleMaxMs: number | null;
}

const tickContext = new AsyncLocalStorage<TickContext>();
const activeWakers = new Map<string, Set<() => void>>();

/**
 * Marks the currently running job-host tick as idle so the host can back off
 * exponentially up to `maxIdleMs` while empty. No-op outside a job-host tick.
 */
export function noteJobIdle(maxIdleMs = DEFAULT_MAX_IDLE_MS): void {
  const ctx = tickContext.getStore();
  if (ctx) ctx.idleMaxMs = maxIdleMs;
}

/** Wakes any backed-off job registered under `name` immediately when new work is written. */
export function wakeJob(name: string): void {
  const set = activeWakers.get(name);
  if (!set) return;
  for (const wake of set) wake();
}

export function createJobHost(opts?: {
  setIntervalFn?: typeof setInterval;
  clearIntervalFn?: typeof clearInterval;
  now?: () => number;
  maxRateLimitBackoffMs?: number;
  onError?: (name: string, err: unknown) => void;
}): JobHost {
  const customInterval = opts?.setIntervalFn;
  const clearI = opts?.clearIntervalFn ?? clearInterval;
  const now = opts?.now ?? Date.now;
  const onError = opts?.onError ?? ((name, err) => console.error(`[job-host] ${name}`, err));
  const stoppers = new Map<string, () => void>();

  return {
    every(name, intervalMs, tick) {
      if (!name.trim()) throw new Error('job name required');
      if (!Number.isFinite(intervalMs) || intervalMs <= 0) throw new Error('intervalMs must be > 0');
      if (stoppers.has(name)) throw new Error(`job already scheduled: ${name}`);

      const maxBackoffMs = opts?.maxRateLimitBackoffMs ?? Math.max(intervalMs * 16, DEFAULT_MAX_RATE_LIMIT_BACKOFF_MS);
      let stopped = false;
      let running = false;
      let rateLimitStreak = 0;
      let backoffUntil = 0;
      let idleStreak = 0;
      let currentIdleMs = intervalMs;
      let wakeQueued = false;
      let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
      let intervalHandle: ReturnType<typeof setInterval> | null = null;

      const scheduleNext = (delayMs: number) => {
        if (stopped || customInterval) return;
        if (timeoutHandle != null) clearTimeout(timeoutHandle);
        timeoutHandle = setTimeout(() => {
          timeoutHandle = null;
          runTick();
        }, delayMs);
      };

      const runTick = () => {
        if (stopped || running) return;
        const t = now();
        if (backoffUntil > t) {
          scheduleNext(backoffUntil - t);
          return;
        }
        running = true;
        wakeQueued = false;
        const ctx: TickContext = { idleMaxMs: null };
        let nextDelayMs = intervalMs;
        void tickContext
          .run(ctx, () => Promise.resolve().then(() => tick()))
          .then(
            () => {
              rateLimitStreak = 0;
              backoffUntil = 0;
              if (ctx.idleMaxMs !== null && !wakeQueued) {
                const maxIdle = Math.max(intervalMs, ctx.idleMaxMs);
                idleStreak += 1;
                currentIdleMs = idleStreak >= 2 ? Math.min(currentIdleMs * 2, maxIdle) : intervalMs;
                nextDelayMs = currentIdleMs;
              } else {
                idleStreak = 0;
                currentIdleMs = intervalMs;
                nextDelayMs = wakeQueued ? 0 : intervalMs;
              }
            },
            (err) => {
              idleStreak = 0;
              currentIdleMs = intervalMs;
              if (isRateLimitError(err)) {
                rateLimitStreak += 1;
                const waitMs = Math.min(intervalMs * 2 ** rateLimitStreak, maxBackoffMs);
                backoffUntil = now() + waitMs;
                nextDelayMs = waitMs;
              } else {
                nextDelayMs = intervalMs;
              }
              onError(name, err);
            },
          )
          .finally(() => {
            running = false;
            if (!stopped) scheduleNext(nextDelayMs);
          });
      };

      const wake = () => {
        if (stopped) return;
        idleStreak = 0;
        const wasBackedOff = currentIdleMs > intervalMs;
        currentIdleMs = intervalMs;
        if (running) {
          wakeQueued = true;
        } else if (wasBackedOff) {
          backoffUntil = 0;
          scheduleNext(0);
        }
      };

      let wakers = activeWakers.get(name);
      if (!wakers) {
        wakers = new Set();
        activeWakers.set(name, wakers);
      }
      wakers.add(wake);

      if (customInterval) {
        intervalHandle = customInterval(() => {
          if (running) return;
          if (backoffUntil > now()) return;
          runTick();
        }, intervalMs);
      } else {
        scheduleNext(intervalMs);
      }

      const stop = () => {
        if (stopped) return;
        stopped = true;
        if (timeoutHandle != null) {
          clearTimeout(timeoutHandle);
          timeoutHandle = null;
        }
        if (intervalHandle != null) {
          clearI(intervalHandle);
          intervalHandle = null;
        }
        const registered = activeWakers.get(name);
        if (registered) {
          registered.delete(wake);
          if (registered.size === 0) activeWakers.delete(name);
        }
        stoppers.delete(name);
      };

      stoppers.set(name, stop);
      return { name, stop };
    },
    stopAll() {
      for (const stop of Array.from(stoppers.values())) stop();
    },
    list() {
      return [...stoppers.keys()];
    },
  };
}
