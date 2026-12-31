/**
 * What this browser last knew of a place that not everybody has: its addresses, or its name. Somebody without one must not wait for its read, nor hear
 * that it failed; somebody who has one must. Null: it never knew. Empty: there was none.
 */
export interface PlaceMemory {
  last(user: string): readonly string[] | null;
  /** Whether something lay there when this browser last knew. After a sign-out that is all it still knows of some places (`left-behind.ts`). */
  had(user: string): boolean;
  keep(user: string, all: readonly string[]): void;
  /** "There was none" isn't so any more, and nobody knows yet what is. Whoever opens the page then has to wait for its read, or hear that it failed. */
  maybe(user: string): void;
}
export function createPlaceMemory(name: string): PlaceMemory {
  const known = new Map<string, readonly string[]>();
  const nameOf = (user: string): string => `if.next.${name}.${user}`;
  function inBrowser(user: string): unknown {
    try {
      return JSON.parse(localStorage.getItem(nameOf(user)) ?? 'null');
    } catch {
      return null;
    }
  }
  function last(user: string): readonly string[] | null {
    const said = known.get(user);
    if (said) return said;
    const all = inBrowser(user);
    return Array.isArray(all) ? all.filter((one): one is string => typeof one === 'string') : null;
  }
  return {
    last,
    had: (user) => (last(user)?.length ?? 0) > 0 || (!known.has(user) && inBrowser(user) === true),
    keep(user, all) {
      if (last(user)?.join() === all.join()) return;
      known.set(user, all);
      try {
        localStorage.setItem(nameOf(user), JSON.stringify(all));
      } catch {
        // Known for as long as the page is open.
      }
    },
    maybe(user) {
      known.delete(user);
      try {
        localStorage.setItem(nameOf(user), 'true');
      } catch {
        // Only this page knows it.
      }
    },
  };
}
