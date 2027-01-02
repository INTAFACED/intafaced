import { logLine } from '@intafaced/feature-kit';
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
 * Lets the running job wait longer, up to `maxIdleMs`, while it finds nothing to do. No-op outside a job-host tick.
 *
 * Only for a job whose delay harms nobody: `wakeJob` reaches this process alone, so work that another process wrote
 * waits the full time. A job that protects a person, moves their money or tells them something never calls this.
 */
export function noteJobIdle(maxIdleMs = DEFAULT_MAX_IDLE_MS): void {
  const ctx = tickContext.getStore();
  if (ctx) ctx.idleMaxMs = maxIdleMs;
}

/** Ends the longer wait of the job `name`, in this process only. */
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
  const setI = opts?.setIntervalFn ?? setInterval;
  const clearI = opts?.clearIntervalFn ?? clearInterval;
  const now = opts?.now ?? Date.now;
  const onError =
    opts?.onError ??
    ((name, err) => process.stderr.write(logLine({ level: 'error', msg: 'trade.job_host.tick_failed', job: name, message: String(err) })));
  const stoppers = new Map<string, () => void>();

  return {
    every(name, intervalMs, tick) {
      if (!name.trim()) throw new Error('job name required');
      if (!Number.isFinite(intervalMs) || intervalMs <= 0) throw new Error('intervalMs must be > 0');
      if (stoppers.has(name)) throw new Error(`job already scheduled: ${name}`);

      const maxBackoffMs = opts?.maxRateLimitBackoffMs ?? Math.max(intervalMs * 16, DEFAULT_MAX_RATE_LIMIT_BACKOFF_MS);
      let running = false;
      let rateLimitStreak = 0;
      let backoffUntil = 0;
      let idleMs = 0;
      let idleUntil = 0;
      let woken = false;

      const run = () => {
        if (running || backoffUntil > now()) return;
        running = true;
        woken = false;
        const startedAt = now();
        const ctx: TickContext = { idleMaxMs: null };
        return tickContext
          .run(ctx, () => Promise.resolve().then(() => tick()))
          .then(
            () => {
              rateLimitStreak = 0;
              backoffUntil = 0;
              if (ctx.idleMaxMs === null || woken) {
                idleMs = 0;
                idleUntil = 0;
                return;
              }
              idleMs = idleMs === 0 ? intervalMs : Math.min(idleMs * 2, Math.max(intervalMs, ctx.idleMaxMs));
              idleUntil = startedAt + idleMs - intervalMs / 2;
            },
            (err) => {
              idleMs = 0;
              idleUntil = 0;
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
      };

      const wake = () => {
        woken = true;
        const waiting = idleUntil > now();
        idleMs = 0;
        idleUntil = 0;
        if (waiting) void run();
      };

      const wakers = activeWakers.get(name) ?? new Set();
      activeWakers.set(name, wakers.add(wake));
      const id = setI(() => (idleUntil > now() ? undefined : run()), intervalMs);

      const stop = () => {
        if (!stoppers.delete(name)) return;
        clearI(id);
        wakers.delete(wake);
        if (wakers.size === 0) activeWakers.delete(name);
      };
      stoppers.set(name, stop);
      return { name, stop };
    },
    stopAll() {
      for (const stop of stoppers.values()) stop();
    },
    list() {
      return [...stoppers.keys()];
    },
  };
}
