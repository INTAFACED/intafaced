const EMPTY: readonly never[] = Object.freeze([]);
const MAX_KEPT_PER_ACCOUNT = 32;

interface AccountCache<T> {
  readonly named: Map<string, readonly T[]>;
  all?: { readonly rows: readonly T[]; readonly sorted: boolean; readonly at: (row: T) => Date };
  readonly slices: Map<number, readonly T[]>;
}

function isSorted<T>(rows: readonly T[], at: (row: T) => Date): boolean {
  let prev = Number.NEGATIVE_INFINITY;
  for (const row of rows) {
    const ms = at(row).getTime();
    if (Number.isNaN(ms) || ms < prev) return false;
    prev = ms;
  }
  return true;
}

function firstAtOrAfter<T>(rows: readonly T[], since: number, at: (row: T) => Date): number {
  let lo = 0;
  let hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const row = rows[mid];
    if (row !== undefined && at(row).getTime() < since) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function keepBounded<K, T>(cache: Map<K, readonly T[]>, key: K, make: () => readonly T[]): readonly T[] {
  const existing = cache.get(key);
  if (existing !== undefined) {
    if (cache.size > 1) {
      cache.delete(key);
      cache.set(key, existing);
    }
    return existing;
  }
  const list = Object.freeze(make());
  cache.set(key, list);
  if (cache.size > MAX_KEPT_PER_ACCOUNT) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  return list;
}

/**
 * An account's long lists as they were last read out, until the account changes: open pages ask for them again and again. Each list
 * is frozen, so the answer that carries it is packed only once too.
 */
export class KeptLists<T> {
  private readonly byAccount = new Map<number, AccountCache<T>>();

  private cacheOf(no: number): AccountCache<T> {
    let cache = this.byAccount.get(no);
    if (!cache) {
      cache = { named: new Map(), slices: new Map() };
      this.byAccount.set(no, cache);
    }
    return cache;
  }

  has(no: number): boolean {
    return this.byAccount.has(no);
  }

  list(no: number, name: string, make: () => readonly T[]): readonly T[] {
    return keepBounded(this.cacheOf(no).named, name, make);
  }

  since(no: number, since: number, { at, all }: { readonly at: (row: T) => Date; readonly all: () => readonly T[] }): readonly T[] {
    if (Number.isNaN(since)) return EMPTY;
    const cache = this.cacheOf(no);
    if (!cache.all) {
      const rows = Object.freeze(all());
      cache.all = { rows, sorted: isSorted(rows, at), at };
    }
    const { rows, sorted } = cache.all;
    if (rows.length === 0) return rows;
    if (sorted) {
      const first = rows[0];
      if (first !== undefined && since <= at(first).getTime()) return rows;
      const last = rows[rows.length - 1];
      if (last !== undefined && since > at(last).getTime()) return EMPTY;
      const start = firstAtOrAfter(rows, since, at);
      // Two moments with as many rows after them have the same rows after them.
      return keepBounded(cache.slices, rows.length - start, () => rows.slice(start));
    }
    const filtered = rows.filter((row) => at(row).getTime() >= since);
    if (filtered.length === rows.length) return rows;
    if (filtered.length === 0) return EMPTY;
    return keepBounded(cache.slices, filtered.length, () => filtered);
  }

  /**
   * Extends an already-cached list with newly committed rows when every row preserves its order. Uncached accounts stay uncached, and
   * any out-of-order row drops the account's cache so the next read comes back fresh from the store.
   */
  append(no: number, added: readonly T[], ordered?: (prev: T, next: T) => boolean): void {
    if (added.length === 0) return;
    const cache = this.byAccount.get(no);
    if (!cache) return;
    if (!cache.all || !cache.all.sorted) {
      this.forget(no);
      return;
    }
    const { rows, at } = cache.all;
    let prev = rows[rows.length - 1];
    let prevMs = prev === undefined ? Number.NEGATIVE_INFINITY : at(prev).getTime();
    if (Number.isNaN(prevMs)) {
      this.forget(no);
      return;
    }
    for (const next of added) {
      const nextMs = at(next).getTime();
      if (Number.isNaN(nextMs) || nextMs < prevMs || (prev !== undefined && ordered && !ordered(prev, next))) {
        this.forget(no);
        return;
      }
      prev = next;
      prevMs = nextMs;
    }
    cache.all = { rows: Object.freeze([...rows, ...added]), sorted: true, at };
    cache.slices.clear();
    cache.named.clear();
  }

  forget(no: number): void {
    this.byAccount.delete(no);
  }

  clear(): void {
    this.byAccount.clear();
  }
}
