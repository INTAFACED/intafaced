import { useCallback, useRef } from 'react';

export function useReveal<E extends Element>(
  news: string,
  { onMount = false, block = 'nearest' }: { onMount?: boolean; block?: ScrollLogicalPosition } = {},
) {
  const seen = useRef<string | null>(null);
  return useCallback(
    (el: E | null) => {
      if (!el) return;
      const before = seen.current;
      seen.current = news;
      if (before === null ? onMount : before !== news) el.scrollIntoView?.({ block, inline: 'nearest' });
    },
    [news, onMount, block],
  );
}
