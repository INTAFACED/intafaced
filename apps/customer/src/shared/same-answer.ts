export function share(prev: unknown, next: unknown, opts: { stampAt?: string } = {}): unknown {
  return shareFrom(prev, next, opts.stampAt ?? null);
}

/** Most answers say what the last one said, so a copy is made only once a part of it is another one. */
function shareFrom(prev: unknown, next: unknown, stampAt: string | null): unknown {
  if (Object.is(prev, next)) return prev;
  if (Array.isArray(prev) && Array.isArray(next)) return shareList(prev, next);
  if (!plain(prev) || !plain(next)) return next;
  const keys = Object.keys(next);
  let same = keys.length === Object.keys(prev).length;
  let out: Record<string, unknown> | null = null;
  for (const k of keys) {
    const [was, now] = [prev[k], next[k]];
    if (k === stampAt || was === now) {
      if (was === undefined && !Object.hasOwn(prev, k)) same = false;
      continue;
    }
    const is = typeof now === 'object' && now !== null ? shareFrom(was, now, null) : now;
    if (is !== was) same = false;
    if (is !== now) (out ??= { ...next })[k] = is;
  }
  return same ? prev : (out ?? next);
}

function shareList(prev: readonly unknown[], next: readonly unknown[]): readonly unknown[] {
  let same = next.length === prev.length;
  let out: unknown[] | null = null;
  for (let at = 0; at < next.length; at += 1) {
    const [was, now] = [prev[at], next[at]];
    if (was === now) continue;
    const is = typeof now === 'object' && now !== null ? shareFrom(was, now, null) : now;
    if (is !== was) same = false;
    if (is !== now) (out ??= [...next])[at] = is;
  }
  return same ? prev : (out ?? next);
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
