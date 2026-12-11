import { useCallback, useRef } from 'react';

export function useFocusOn<E extends HTMLElement>(
  news: number | string | null,
  { block = 'start', unlessDialog = false }: { block?: ScrollLogicalPosition; unlessDialog?: boolean } = {},
): (el: E | null) => void {
  const said = useRef<number | string | null>(null);
  return useCallback(
    (el: E | null) => {
      if (!el || !news || said.current === news) return;
      said.current = news;
      if (unlessDialog && document.querySelector('[role="dialog"]')) return;
      el.focus({ preventScroll: true });
      el.scrollIntoView?.({ block });
    },
    [news, block, unlessDialog],
  );
}
