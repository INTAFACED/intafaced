import { useCallback, useMemo, useState } from 'react';
import { useKept } from '../../../shared/kept';
import { keyOf } from '../../../shared/object-key';
import { useResource } from '../../../shared/resource';

export { useCursorList, type ListState } from '../../../shared/cursor-list';
export { useNow } from '../../../shared/use-now';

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
      }
    },
    [name, fallback],
  );
  return [value, set];
}

export function useReadAt(ready: boolean, signal: unknown): string | null {
  const [read, setRead] = useState<{ signal: unknown; at: string } | null>(() => (ready ? { signal, at: new Date().toISOString() } : null));
  if (!ready) {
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

export function useMemberNames(portal: import('./api').PortalApi): ReadonlyMap<string, string> {
  const team = useResource((signal) => portal.teamList(undefined, '', signal), `portal:member-names:${keyOf(portal)}`);
  const read = team.resource.status === 'ready' ? team.resource.data : null;
  const names = useMemo(() => (read ? new Map(read.items.flatMap((m) => (m.label ? [[m.userId, m.label] as const] : []))) : null), [read]);
  return useKept(names) ?? NO_NAMES;
}
const NO_NAMES: ReadonlyMap<string, string> = new Map();
