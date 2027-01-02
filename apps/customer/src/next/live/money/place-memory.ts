/**
 * What this browser last knew of a place that not everybody has: its addresses, or its name. Null: it never knew. Empty: there was none. That is of before:
 * since then money can have gone there from another device, so a total never takes it for an answer. It waits for the read, and names one that failed.
 */
export interface PlaceMemory {
  last(user: string): readonly string[] | null;
  /** Whether something lay there when this browser last knew. After a sign-out that is all it still knows of some places (`left-behind.ts`). */
  had(user: string): boolean;
  keep(user: string, all: readonly string[]): void;
  /** "There was none" isn't so any more, and nobody knows yet what is. Whoever opens the page then has to wait for its read, or hear that it failed. */
  maybe(user: string): void;
}
/** Beside a place that couldn't be read, for somebody who had none: it is most likely still so, and nobody can say it. */
export const HAD_NONE = 'There was none when we last looked.';
/** So long an answer that there is none stands while the read of now fails. After that it is one of before. */
const NONE_STANDS_MS = 2 * 60_000;
export const isPast = ({ at, late }: { readonly at: number; readonly late?: boolean }): boolean =>
  late === true && at > 0 && Date.now() - at > NONE_STANDS_MS;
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
