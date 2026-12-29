/**
 * Glitch-free topological batching for reactive stores.
 *
 * Updates queued inside `batch()` are flushed in increasing topological depth order (so a derived node
 * with multiple updated parents recomputes once, never with half-updated intermediate state), followed
 * by leaf listeners (such as React subscribers) once all derived values have stabilized.
 */
export const LEAF_DEPTH = 1_000_000;

let depth = 0;
let flushing = false;
const buckets = new Map<number, Set<() => void>>();

export const isBatching = (): boolean => depth > 0 || flushing;

export function scheduleBatch(level: number, task: () => void): void {
  let bucket = buckets.get(level);
  if (!bucket) {
    bucket = new Set();
    buckets.set(level, bucket);
  }
  bucket.add(task);
}

function drain(): void {
  if (flushing) return;
  flushing = true;
  try {
    while (buckets.size > 0) {
      let min = Infinity;
      for (const level of buckets.keys()) if (level < min) min = level;
      const bucket = buckets.get(min)!;
      buckets.delete(min);
      for (const task of bucket) task();
    }
  } finally {
    flushing = false;
  }
}

export function batch<T>(fn: () => T): T {
  depth += 1;
  try {
    return fn();
  } finally {
    depth -= 1;
    if (depth === 0) drain();
  }
}

export function batchRun(level: number, task: () => void): void {
  if (depth > 0 || flushing) {
    scheduleBatch(level, task);
    return;
  }
  batch(() => scheduleBatch(level, task));
}
