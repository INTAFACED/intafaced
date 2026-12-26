/**
 * A value with everything it ever was. Each change of the world has a number, so any server can be asked what it saw at an earlier one.
 */
export class Kept<T> {
  private readonly first: { readonly at: number; value: T };
  private readonly rows: { readonly at: number; value: T }[];
  private last: { readonly at: number; value: T };
  constructor(first: T) {
    this.first = { at: 0, value: first };
    this.last = this.first;
    this.rows = [this.first];
  }
  get now(): T {
    return this.last.value;
  }
  set(change: number, value: T): void {
    const { last } = this;
    if (last.at === change) last.value = value;
    else {
      this.last = { at: change, value };
      this.rows.push(this.last);
    }
  }
  at(change: number): T {
    return (this.rows[lastUpTo(this.rows, (r) => r.at, change)] ?? this.first).value;
  }
}

/** The place of the last row whose number is not above `most`, or -1. The rows are in order. */
export function lastUpTo<T>(rows: readonly T[], of: (row: T) => number, most: number): number {
  let [low, high] = [0, rows.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    const row = rows[middle];
    if (row !== undefined && of(row) <= most) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}

/** The same numbers every time for the same seed (mulberry32). */
export function dice(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}
