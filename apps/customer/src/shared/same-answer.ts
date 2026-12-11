export function share(prev: unknown, next: unknown, opts: { stampAt?: string } = {}): unknown {
  return shareFrom(prev, next, opts.stampAt ?? null);
}

function shareFrom(prev: unknown, next: unknown, stampAt: string | null): unknown {
  if (Object.is(prev, next)) return prev;
  if (Array.isArray(prev) && Array.isArray(next)) {
    const out = next.map((v, i) => shareFrom(prev[i], v, null));
    return out.length === prev.length && out.every((v, i) => v === prev[i]) ? prev : out;
  }
  if (!plain(prev) || !plain(next)) return next;
  const keys = Object.keys(next);
  let same = keys.length === Object.keys(prev).length;
  const out: Record<string, unknown> = {};
  for (const k of keys) {
    const stamp = k === stampAt;
    out[k] = stamp ? next[k] : shareFrom(prev[k], next[k], null);
    if (!Object.hasOwn(prev, k) || (!stamp && out[k] !== prev[k])) same = false;
  }
  return same ? prev : out;
}

export const plain = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && [Object.prototype, null].includes(Object.getPrototypeOf(v));

export function sameRefusal(a: object | null, b: object | null): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  const { requestId: _a, ...left } = a as { requestId?: unknown };
  const { requestId: _b, ...right } = b as { requestId?: unknown };
  return share(left, right) === left;
}
