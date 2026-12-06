import { useCallback, useMemo, useState } from 'react';
import { useKept } from '../../../shared/kept';
import { keyOf } from '../../../shared/object-key';
import { useResource } from '../../../shared/resource';

export { useCursorList, type ListState } from '../../../shared/cursor-list';
/** The current time, refreshed on a timer, so a request that expires while the page is open is seen to expire. */
export { useNow } from '../../../shared/use-now';

/** Filters live in the URL (B3) so a filtered view can be shared and survives a reload. Falls back to memory without a browser. */
export function useUrlParam(name: string, fallback = ''): [string, (value: string) => void] {
  const read = () => {
    try {
      return new URLSearchParams(location.search).get(name) ?? fallback;
    } catch {
      return fallback;
    }
  };
  const [value, setValue] = useState(read);
  const set = useCallback(
    (next: string) => {
      setValue(next);
      try {
        const url = new URL(location.href);
        if (next && next !== fallback) url.searchParams.set(name, next);
        else url.searchParams.delete(name);
        history.replaceState(history.state, '', url.pathname + url.search + url.hash);
      } catch {
        /* the URL is a convenience; the filter still applies */
      }
    },
    [name, fallback],
  );
  return [value, set];
}

/**
 * The moment a read finished, kept so the page can say how old its numbers are (B12). It changes only when a new
 * answer arrives, not on every render. `null` while loading or after a refusal.
 *
 * Only a ready answer is stamped and kept: while a read is loading, `useResource` hands back a new loading object on
 * every render, and keeping that one in state would set state on every render and never settle (a room that reloads
 * after a write would stop rendering).
 */
export function useReadAt(ready: boolean, signal: unknown): string | null {
  const [read, setRead] = useState<{ signal: unknown; at: string } | null>(() => (ready ? { signal, at: new Date().toISOString() } : null));
  if (!ready) {
    // Forget the stamp once, so the same answer ready again is stamped anew, as main's effect did.
    if (read !== null) setRead(null);
    return null;
  }
  if (read === null || read.signal !== signal) {
    const next = { signal, at: new Date().toISOString() };
    setRead(next);
    return next.at;
  }
  return read.at;
}

/** Names for team members, where the team list can be read. If it cannot (a role that may not list the team), ids are shown short instead. */
export function useMemberNames(portal: import('./api').PortalApi): ReadonlyMap<string, string> {
  const team = useResource((signal) => portal.teamList(undefined, '', signal), `portal:member-names:${keyOf(portal)}`);
  const read = team.resource.status === 'ready' ? team.resource.data : null;
  const names = useMemo(() => (read ? new Map(read.items.flatMap((m) => (m.label ? [[m.userId, m.label] as const] : []))) : null), [read]);
  return useKept(names) ?? NO_NAMES;
}
const NO_NAMES: ReadonlyMap<string, string> = new Map();
