import { useCallback, useState } from 'react';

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
      } catch {}
    },
    [name, fallback],
  );
  return [value, set];
}
