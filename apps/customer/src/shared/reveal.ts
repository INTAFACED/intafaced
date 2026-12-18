import { useCallback, useRef } from 'react';

function revealInStripOnly(el: Element) {
  const strip = el.parentElement;
  if (!strip) return;
  const [box, item] = [strip.getBoundingClientRect(), el.getBoundingClientRect()];
  const by = item.left < box.left ? item.left - box.left : item.right > box.right ? item.right - box.right : 0;
  if (by !== 0) strip.scrollBy?.({ left: by });
}

export function useReveal<E extends Element>(
  news: string,
  { onMount = false, block = 'nearest', along = false }: { onMount?: boolean; block?: ScrollLogicalPosition; along?: boolean } = {},
) {
  const seen = useRef<string | null>(null);
  return useCallback(
    (el: E | null) => {
      if (!el) return;
      const before = seen.current;
      seen.current = news;
      if (!(before === null ? onMount : before !== news)) return;
      if (along) revealInStripOnly(el);
      else el.scrollIntoView?.({ block, inline: 'nearest' });
    },
    [news, onMount, block, along],
  );
}
