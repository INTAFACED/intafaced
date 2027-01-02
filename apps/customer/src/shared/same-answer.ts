export function share(prev: unknown, next: unknown, opts: { stampAt?: string } = {}): unknown {
  return shareFrom(prev, next, opts.stampAt ?? null);
}

/** Most answers say what the last one said, so a copy is made only once a part of it is another one. */
function shareFrom(prev: unknown, next: unknown, stampAt: string | null): unknown {
  if (Object.is(prev, next)) return prev;
  if (Array.isArray(prev) && Array.isArray(next)) return shareList(prev, next);
  if (!plain(prev) || !plain(next)) return next;
  // `for in` makes no list of the names, and a plain object inherits none.
  let same = true;
  let count = 0;
  let out: Record<string, unknown> | null = null;
  for (const k in next) {
    count += 1;
    const was = prev[k];
    const now = next[k];
    if (k === stampAt || was === now) {
      if (was === undefined && !Object.hasOwn(prev, k)) same = false;
      continue;
    }
    const is = typeof now === 'object' && now !== null ? shareFrom(was, now, null) : now;
    if (is !== was) same = false;
    if (is !== now) (out ??= { ...next })[k] = is;
  }
  if (same) {
    for (const _ in prev) {
      count -= 1;
      if (count < 0) {
        same = false;
        break;
      }
    }
    if (count !== 0) same = false;
  }
  return same ? prev : (out ?? next);
}

/** This many rows at most come or go in one place before the rows behind them count as other ones. */
const SHIFT_MOST = 64;
/** So often at most does one list look for where its rows went, so that a list that is new throughout costs no more than one walk. */
const SEARCHES_MOST = 8;

/**
 * A row that came on top moves all the others down by one. So the two lists are walked side by side, and where they part, the rows that came or went
 * are stepped over: each row is held against its own earlier self.
 */
function shareList(prev: readonly unknown[], next: readonly unknown[]): readonly unknown[] {
  let same = next.length === prev.length;
  let out: unknown[] | null = null;
  let searches = 0;
  // how far a row stands below its earlier place
  let down = 0;
  for (let at = 0; at < next.length; at += 1) {
    const now = next[at];
    let was = prev[at - down];
    if (was === now) continue;
    // Fast path for in-place row updates (e.g. liveMarks replacing a few entries in a 400-market list):
    // if the next row already matches by reference (or this is the last element of equal-length lists),
    // there is no insertion/removal shift here, so skip the redundant `alike` traversal before `shareFrom`.
    if (
      down === 0 &&
      next.length === prev.length &&
      typeof now === 'object' &&
      now !== null &&
      (at + 1 === next.length || prev[at + 1] === next[at + 1])
    ) {
      const is = shareFrom(was, now, null);
      if (is !== was) same = false;
      if (is !== now) (out ??= [...next])[at] = is;
      continue;
    }
    let is = now;
    if (alike(was, now)) is = was;
    else {
      same = false;
      if (typeof now !== 'object' || now === null || at - down >= prev.length) continue;
      const onlyThisOne = at + 1 < next.length && at + 1 - down < prev.length && alike(prev[at + 1 - down], next[at + 1]);
      const by = onlyThisOne || searches >= SEARCHES_MOST ? 0 : shiftAt(prev, at - down, next, at);
      if (!onlyThisOne) searches += 1;
      down += by;
      if (by > 0) {
        // the rows from here to the one before `at + by` are new
        at += by - 1;
        continue;
      }
      was = prev[at - down];
      is = by < 0 ? was : shareFrom(was, now, null);
    }
    if (is !== now) (out ??= [...next])[at] = is;
  }
  return same ? prev : (out ?? next);
}

/** How many rows came here (above zero) or went (below zero). Zero: neither is seen. */
function shiftAt(prev: readonly unknown[], from: number, next: readonly unknown[], at: number): number {
  for (let by = 1; by <= SHIFT_MOST; by += 1) {
    if (at + by < next.length && alike(prev[from], next[at + by])) return by;
    if (from + by < prev.length && alike(prev[from + by], next[at])) return -by;
  }
  return 0;
}

/** Whether `shareFrom` would give the earlier one back. It stops at the first difference and makes no copy. */
function alike(was: unknown, now: unknown): boolean {
  if (was === now) return true;
  if (typeof was !== 'object' || typeof now !== 'object') return false;
  if (Array.isArray(was) && Array.isArray(now)) {
    if (was.length !== now.length) return false;
    for (let at = 0; at < now.length; at += 1) if (!alike(was[at], now[at])) return false;
    return true;
  }
  if (!plain(was) || !plain(now)) return false;
  // `for in` makes no list of the names, and a plain object inherits none
  let more = 0;
  for (const k in now) {
    const before = was[k];
    if (!alike(before, now[k]) || (before === undefined && !Object.hasOwn(was, k))) return false;
    more += 1;
  }
  for (const _ in was) more -= 1;
  return more === 0;
}

export const plain = (v: unknown): v is Record<string, unknown> => {
  if (typeof v !== 'object' || v === null) return false;
  const from: unknown = Object.getPrototypeOf(v);
  return from === Object.prototype || from === null;
};

export function sameRefusal(a: object | null, b: object | null): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  const { requestId: _a, ...left } = a as { requestId?: unknown };
  const { requestId: _b, ...right } = b as { requestId?: unknown };
  return share(left, right) === left;
}
