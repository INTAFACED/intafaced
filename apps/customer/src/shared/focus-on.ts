import { useCallback, useRef } from 'react';

/**
 * A ref that gives its element keyboard focus and brings it into view (garden/no-effect-in-product) for each new `news`:
 * a heading the person lands on when a room opens (a constant `news`), or when an action's answer puts it on screen (a
 * count that grows). `0` or `null` is no news; the same news is not said twice, even when the element comes and goes.
 * `unlessDialog` leaves focus where it is while a dialog is open. A ref callback, not an effect: React calls it again
 * only when `news` changes or the element is put on screen.
 */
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
