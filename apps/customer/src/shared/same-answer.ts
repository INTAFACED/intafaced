/**
 * An answer read again, kept as the one already on screen where it reads the same. Every poll parses a new
 * object, so an answer that didn't change still compared as new by reference and redrew everything that showed it.
 *
 * `share(prev, next)` is `next` with each part that reads the same as in `prev` replaced by prev's own, and prev itself
 * when every part does; with `{ stampAt: 'asOf' }`, the root's `asOf` is set aside when comparing (the venue stamps every
 * answer anew), so an answer whose only change is that stamp is prev. Only plain objects and arrays are walked; anything
 * else compares by `Object.is`.
 */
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

/** The same refusal read again: its request id differs every time, so it is compared by what it says. */
export function sameRefusal(a: object | null, b: object | null): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  const { requestId: _a, ...left } = a as { requestId?: unknown };
  const { requestId: _b, ...right } = b as { requestId?: unknown };
  return share(left, right) === left;
}
