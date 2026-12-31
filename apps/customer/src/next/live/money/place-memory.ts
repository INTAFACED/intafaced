/**
 * What this browser last knew of a place that not everybody has: its addresses, or its name. Somebody without one must not wait for its read, nor hear
 * that it failed; somebody who has one must. Null: it never knew. Empty: there was none.
 */
export interface PlaceMemory {
  last(user: string): readonly string[] | null;
  keep(user: string, all: readonly string[]): void;
  /** What was known isn't so any more, and nobody knows yet what is. */
  forget(user: string): void;
}
export function createPlaceMemory(name: string): PlaceMemory {
  const known = new Map<string, readonly string[]>();
  const nameOf = (user: string): string => `if.next.${name}.${user}`;
  function last(user: string): readonly string[] | null {
    const said = known.get(user);
    if (said) return said;
    try {
      const all: unknown = JSON.parse(localStorage.getItem(nameOf(user)) ?? 'null');
      return Array.isArray(all) ? all.filter((one): one is string => typeof one === 'string') : null;
    } catch {
      return null;
    }
  }
  return {
    last,
    keep(user, all) {
      if (last(user)?.join() === all.join()) return;
      known.set(user, all);
      try {
        localStorage.setItem(nameOf(user), JSON.stringify(all));
      } catch {
        // Known for as long as the page is open.
      }
    },
    forget(user) {
      known.delete(user);
      try {
        localStorage.removeItem(nameOf(user));
      } catch {
        // It wasn't kept there either.
      }
    },
  };
}
