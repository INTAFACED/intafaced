import type { Known, Live, Plug, Told } from '../plug.ts';

const noop = (): void => {};
const unwatch = (): (() => void) => noop;

/**
 * A value that never changes, for what isn't there yet. It answers with the same snapshot object on every read:
 * a fresh object at every read would send React's `useSyncExternalStore` into an infinite loop.
 */
export const still = <T>(snapshot: Known<T>): Live<T> => ({ read: () => snapshot, watch: unwatch });

/** A filtered view cannot acknowledge the whole list. On the live engine only watching `became` leaves unseen orders protected. */
export const filteredAnswers = (plug: Plug): Live<readonly Told[]> | undefined => plug.became ?? plug.told;

/** Not there yet. */
export const NOT_YET: Live<never> = still<never>({ is: 'loading' });

function seenPair(seen: WeakMap<object, WeakSet<object>>, a: object, b: object): boolean {
  let peers = seen.get(a);
  if (peers?.has(b)) return true;
  if (!peers) {
    peers = new WeakSet<object>();
    seen.set(a, peers);
  }
  peers.add(b);
  return false;
}

export function sameValue(a: unknown, b: unknown, seen?: WeakMap<object, WeakSet<object>>): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || a === null || typeof b !== 'object' || b === null) return false;
  const pairs = seen ?? new WeakMap<object, WeakSet<object>>();
  if (seenPair(pairs, a, b)) return true;

  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) if (!sameValue(a[i], b[i], pairs)) return false;
    return true;
  }
  if (a instanceof Date || b instanceof Date) return a instanceof Date && b instanceof Date && Object.is(a.getTime(), b.getTime());
  if (a instanceof RegExp || b instanceof RegExp)
    return a instanceof RegExp && b instanceof RegExp && a.source === b.source && a.flags === b.flags;
  if (a instanceof Map || b instanceof Map) {
    if (!(a instanceof Map && b instanceof Map) || a.size !== b.size) return false;
    for (const [k, v] of a) if (!b.has(k) || !sameValue(v, b.get(k), pairs)) return false;
    return true;
  }
  if (a instanceof Set || b instanceof Set) {
    if (!(a instanceof Set && b instanceof Set) || a.size !== b.size) return false;
    for (const v of a) if (!b.has(v)) return false;
    return true;
  }

  const protoA: unknown = Object.getPrototypeOf(a);
  const protoB: unknown = Object.getPrototypeOf(b);
  if (protoA !== protoB || (protoA !== Object.prototype && protoA !== null)) return false;

  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  if (keys.length !== Object.keys(right).length) return false;
  for (const k of keys) if (!Object.hasOwn(right, k) || !sameValue(left[k], right[k], pairs)) return false;
  return true;
}

/**
 * Whether two `Known<T>` snapshots say the exact same thing, including freshness (`at`) and failure reason (`why`).
 * Uses structural equality that never throws on `bigint`.
 */
export function sameKnown<T>(a: Known<T>, b: Known<T>): boolean {
  if (Object.is(a, b)) return true;
  if (a.is !== b.is) return false;
  if (a.is === 'loading') return true;
  if (a.is === 'unknown') return b.is === 'unknown' && a.why === b.why;
  return (b.is === 'known' || b.is === 'old') && Object.is(a.at, b.at) && sameValue(a.value, b.value);
}
